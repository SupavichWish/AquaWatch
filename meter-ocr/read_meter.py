"""
AquaWatch meter reader: reads the water meter from photos or a camera and prints litres.

  python read_meter.py read                       (every photo in ../photos/esp32)
  python read_meter.py read --follow --new-only   (read each new ESP32 photo as it lands there)
  python read_meter.py read photo.jpg [more.jpg|folder ...] [--debug out.png] [--json] [--time "2026-11-13 09:00"]

Every reading comes with a timestamp: for photos, when the photo was taken (from the camera's
EXIF data, else the time in an ESP32 file name like aquawatch_20261127_223215_..., else the file's
modified time, or --time); when watching a camera, when the frame was grabbed.
  python read_meter.py watch --camera 0 --interval 30 [--upload] [--log readings.csv]
  python read_meter.py learn photo.jpg --digits 0123

Add --live to `read` or `watch` to show each photo and its reading on the website's Live OCR page.
  python read_meter.py serve    (read photos uploaded on the Live OCR page and send back the reading)

`learn` teaches the reader the meter's real digit shapes from a photo whose drum digits you know;
the more digits it has seen, the more accurate the drums get. Tesseract also teaches it
automatically while watching (only digits it reads with high confidence that agree with the
template reading).
"""
from __future__ import annotations

import argparse
import base64
import csv
import datetime as dt
import json
import os
import re
import statistics
import sys
import time
import urllib.error
import urllib.request

import cv2
import numpy as np

from meter_reader import DigitTemplates, MeterReader, choose_font, extract_center_glyph, load_config, save_config, \
    MeterNotFound, round_liters, _binarize_column

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CONFIG = os.path.join(HERE, "meter_config.json")
STATE_FILE = os.path.join(HERE, ".last_reading.json")
# Where the ESP32 camera's photos land; `read` with no photos named reads this folder.
# Set AQUAWATCH_PHOTOS to use a different folder.
PHOTO_DIR = os.environ.get("AQUAWATCH_PHOTOS", os.path.normpath(os.path.join(HERE, "..", "photos", "esp32")))
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".bmp")
# ESP32 file names carry when the photo was saved and its number in the run:
#   aquawatch_20261129_002026_290003_000001.jpg = 29 Nov 2026, 00:20:26.290003, photo 1
ESP32_NAME = re.compile(r"^aquawatch_(\d{8})_(\d{6})_(\d{6})_(\d+)\.(?:jpe?g|png|bmp)$", re.I)
NAME_TIME = re.compile(r"(\d{8})_(\d{6})")  # looser: any name with a date and time in it


def parse_photo_name(path: str) -> dict | None:
    """
    Reads an ESP32 file name: {"time": datetime (with microseconds, this computer's timezone),
    "number": photo number in the run}. None if the name isn't in that format.
    """
    m = ESP32_NAME.match(os.path.basename(path))
    if not m:
        return None
    try:
        t = dt.datetime.strptime(m.group(1) + m.group(2) + m.group(3), "%Y%m%d%H%M%S%f")
    except ValueError:
        return None  # digits that aren't a real date
    return {"time": t.astimezone(), "number": int(m.group(4))}


def photos_in(paths: list[str]) -> list[str]:
    """Photo files from a list of files and folders; folders give their photos in file-name order."""
    out = []
    for p in paths:
        if os.path.isdir(p):
            out += sorted(os.path.join(p, f) for f in os.listdir(p) if f.lower().endswith(IMAGE_EXT))
        else:
            out.append(p)
    return out


def parse_time(text: str) -> dt.datetime:
    """'2026-11-13 09:00' or ISO 8601; without a timezone, this computer's timezone is assumed."""
    t = dt.datetime.fromisoformat(text.strip().replace("T", " "))
    return t.astimezone() if t.tzinfo is None else t


def photo_time(path: str) -> tuple[dt.datetime, str]:
    """
    When the photo was taken, in this order: the time in an ESP32 file name (to the microsecond);
    the camera's EXIF time (DateTimeOriginal); a date and time anywhere in the file name; the
    file's last-modified time. Returns (time with timezone, where it came from).
    """
    esp = parse_photo_name(path)
    if esp:
        return esp["time"], "file name"
    try:
        from PIL import Image
        exif = Image.open(path).getexif()
        sub = exif.get_ifd(0x8769)  # Exif sub-IFD
        raw = sub.get(36867) or sub.get(36868) or exif.get(306)  # DateTimeOriginal / Digitized / DateTime
        if raw:
            t = dt.datetime.strptime(str(raw).strip("\x00 "), "%Y:%m:%d %H:%M:%S")
            offset = sub.get(36881) or sub.get(36880)  # OffsetTimeOriginal / OffsetTime, e.g. "+07:00"
            if offset:
                t = dt.datetime.fromisoformat(f"{t.isoformat()}{str(offset).strip()}")
            else:
                t = t.astimezone()  # camera clock with no zone: take it as this computer's zone
            return t, "photo"
    except Exception:
        pass  # not readable as EXIF: fall back to the file name, then the file time
    m = NAME_TIME.search(os.path.basename(path))
    if m:
        try:
            t = dt.datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
            return t.astimezone(), "file name"
        except ValueError:
            pass  # digits that aren't a date
    t = dt.datetime.fromtimestamp(os.path.getmtime(path)).astimezone().replace(microsecond=0)
    return t, "file modified time"


def read_photo(reader, path, args, fixed, many, state):
    """Reads one photo and prints the result; with --log/--upload, records readings that make sense."""
    img = cv2.imread(path)
    if img is None:
        print(f"{path}: could not open image", file=sys.stderr)
        return
    name = os.path.basename(path) if many else path
    when, source = (fixed, "--time") if fixed else photo_time(path)
    esp = parse_photo_name(path)
    number = esp["number"] if esp else None
    if esp:
        name = f"#{number}"  # the ESP32 file name is all time and number: show it short
        prev = state.get("last_number")
        if prev is not None and number == 1 and prev > 1:
            print("  (camera restarted: photo numbers began again at 1)")
        elif prev is not None and number > prev + 1:
            print(f"  ({number - prev - 1} photo(s) missing before #{number})")
        state["last_number"] = number
    try:
        res = reader.read(img, use_tesseract=not args.no_tesseract)
    except MeterNotFound as e:
        print(f"{name}: {when.isoformat()}  no reading: {e}")
        if args.live:
            print(f"  {live(state['env'], img, when, None, None, f'No reading: {e}')}")
        return
    if args.live:
        print(f"  {live(state['env'], reader.centred(img), when, res.liters, res.confidence)}")
    if args.json:
        print(json.dumps({"image": path, "photo_number": number, "time_stamp": when.isoformat(),
                          "time_source": source, **res.to_dict()}, default=float))
    else:
        drums = "".join(str(d["digit"]) for d in res.drums)
        dials = "  ".join(f"{d['name']}={d['value']:.2f}" for d in res.dials)
        print(f"{name}: {when.isoformat()}  {res.liters} L  ({res.cubic_meters:.3f} m3)  drums {drums}  {dials}  "
              f"confidence {res.confidence:.2f}  (time from {source})")
        for w in res.warnings:
            print(f"  warning: {w}")
    if args.debug:
        out = f"{os.path.splitext(args.debug)[0]}_{os.path.basename(path)}" if many else args.debug
        cv2.imwrite(out, reader.debug_image(res))
        print(f"  debug picture: {out}")
    if args.log or args.upload:
        if res.confidence < args.min_confidence:
            print(f"  not recorded: confidence below {args.min_confidence}")
            return
        status = check_plausible(state.get("last"), when, res.liters, args.max_flow)
        if status != "ok":
            print(f"  not recorded: {status}")
            return
        state["last"] = {"time": when.isoformat(), "liters": res.liters}
        if args.log:
            new = not os.path.exists(args.log)
            with open(args.log, "a", newline="") as f:
                w = csv.writer(f)
                if new:
                    w.writerow(["time_stamp", "water_liters", "confidence", "photo_number", "image"])
                w.writerow([when.isoformat(), res.liters, f"{res.confidence:.2f}", "" if number is None else number,
                            os.path.basename(path)])
        if args.upload:
            try:
                upload(state["env"], when, res.liters)
                print("  uploaded")
            except Exception as e:  # keep going even if the network drops
                print(f"  upload failed: {e}")


def settled(path: str) -> bool:
    """True once a file has stopped growing (the camera has finished writing it)."""
    try:
        size = os.path.getsize(path)
        time.sleep(0.3)
        return size > 0 and os.path.getsize(path) == size
    except OSError:
        return False


def cmd_read(args):
    reader = MeterReader(args.config)
    fixed = parse_time(args.time) if args.time else None
    sources = args.images or [PHOTO_DIR]
    folders = [p for p in sources if os.path.isdir(p)]
    for p in sources:
        if not os.path.exists(p):
            raise FileNotFoundError(f"{p} doesn't exist" + (" (the default photo folder; set AQUAWATCH_PHOTOS or "
                                                             "name photos to read)" if p == PHOTO_DIR else ""))
    paths = photos_in(sources)
    many = len(paths) > 1 or bool(folders)
    state = {"env": load_env() if args.upload or args.live else {}, "last": None}
    if folders:
        print(f"reading {len(paths)} photo(s) from {', '.join(folders)}")
    for path in ([] if args.new_only else paths):
        read_photo(reader, path, args, fixed, many, state)
    if not args.follow:
        return
    if not folders:
        sys.exit("--follow needs a folder to watch")
    seen = set(paths)
    print(f"waiting for new photos in {', '.join(folders)} (Ctrl+C to stop)")
    try:
        while True:
            fresh = [p for p in photos_in(folders) if p not in seen]
            for path in fresh:
                if settled(path):
                    seen.add(path)
                    read_photo(reader, path, args, fixed, True, state)
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("stopped")


def cmd_learn(args):
    """Saves the drum digits from a photo as templates, then picks the closest installed font."""
    cfg = load_config(args.config)
    reader = MeterReader(args.config)
    img = cv2.imread(args.image)
    try:
        res = reader.read(img, use_tesseract=False)
    except MeterNotFound as e:
        sys.exit(f"{args.image}: {e}")
    aligned = cv2.cvtColor(reader._last_aligned, cv2.COLOR_BGR2GRAY)
    dcfg = cfg["drums"]
    if len(args.digits) != len(dcfg["columns"]):
        sys.exit(f"--digits must have {len(dcfg['columns'])} digits (one per drum)")
    learned = {}
    for c, d, want in zip(dcfg["columns"], res.drums, args.digits):
        obs = _binarize_column(aligned[c["y0"]:c["y1"], c["x0"]:c["x1"]])
        glyph = extract_center_glyph(obs, c.get("line_y", dcfg["line_y"]) - c["y0"], dcfg["glyph_height"])
        if glyph is None:
            print(f"drum showing {want}: digit is mid-roll or clipped, skipped")
            continue
        path = DigitTemplates.save_learned(int(want), glyph)
        learned.setdefault(int(want), []).append(glyph)
        print(f"learned digit {want}" + (f" -> {os.path.relpath(path, HERE)}" if path else " (already have enough samples)"))
    if learned:
        name, stroke, ws = choose_font(dcfg["glyph_height"], learned)
        if name:
            cfg["font"] = {"name": name, "stroke": stroke, "width_scale": round(ws, 3)}
            save_config(cfg, args.config)
            print(f"closest font for unlearned digits: {name} (stroke {stroke}, width x{ws:.2f})")


# --------------------------------------------------------------------------------------------
# Watching a camera
# --------------------------------------------------------------------------------------------

# --------------------------------------------------------------------------------------------
# The website's Live OCR page
# --------------------------------------------------------------------------------------------

# The page listens on this Supabase Realtime broadcast topic. Nothing is stored: the photo and the
# reading go straight to whoever has the page open, and the page shows "Offline" when none arrive.
LIVE_TOPIC = "meter-ocr"
LIVE_MAX_CHARS = 200_000  # Realtime messages are capped (256 KB on the free plan): keep the photo under this


def live_image(img) -> str:
    """The photo as a JPEG data URL, made smaller until it fits in one Realtime message."""
    h, w = img.shape[:2]
    data = ""
    for side, quality in ((1280, 80), (960, 75), (720, 70), (540, 65), (400, 60)):
        scale = min(1.0, side / max(h, w))
        small = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA) if scale < 1 else img
        ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, quality])
        data = base64.b64encode(buf.tobytes()).decode() if ok else ""
        if data and len(data) <= LIVE_MAX_CHARS:
            break
    return f"data:image/jpeg;base64,{data}"


def send_live(env: dict, img, when: dt.datetime, liters: int | None, confidence: float | None,
              note: str | None = None, request_id: str | None = None) -> None:
    """Sends a photo and what was read from it to the Live OCR page (liters None = no reading)."""
    url = env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL")
    key = (env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
           or env.get("SUPABASE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY"))
    if not url or not key:
        raise RuntimeError("Supabase URL or key missing from .env")
    reading = None
    if liters is not None:
        reading = {"liters": liters, "cubic_meters": liters // 1000, "l100": liters // 100 % 10,
                   "l10": liters // 10 % 10, "l1": liters % 10, "confidence": round(float(confidence or 0), 3)}
    payload = {"image": live_image(img), "time_stamp": when.isoformat(), "reading": reading, "note": note,
               "id": request_id}
    body = json.dumps({"messages": [{"topic": LIVE_TOPIC, "event": "frame", "payload": payload}]}).encode()
    req = urllib.request.Request(f"{url.rstrip('/')}/realtime/v1/api/broadcast", data=body, method="POST", headers={
        "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=15).close()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Supabase refused the live photo ({e.code}): {e.read().decode(errors='replace')[:200]}") from None


def live(env: dict, img, when, liters, confidence, note=None, request_id=None) -> str:
    """send_live, but never stops the reader: returns a short status for the printed line."""
    try:
        send_live(env, img, when, liters, confidence, note, request_id)
        return "sent to Live OCR"
    except Exception as e:  # keep reading even if the network drops
        return f"Live OCR failed: {e}"


def live_url(env: dict) -> tuple[str, str]:
    """The Supabase Realtime websocket address and key, from .env."""
    url = (env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
    key = (env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
           or env.get("SUPABASE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY"))
    if not url or not key:
        sys.exit("Supabase URL or key missing from ../website/.env")
    ws = url.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
    return f"{ws}/realtime/v1/websocket?apikey={key}&vsn=1.0.0", key


def answer_upload(reader, env: dict, request: dict, args) -> None:
    """Reads one photo uploaded on the Live OCR page and sends the result back to the page."""
    rid = str(request.get("id") or "")[:64]
    image = str(request.get("image") or "")
    try:
        when = parse_time(str(request["taken"])) if request.get("taken") else dt.datetime.now().astimezone()
    except ValueError:
        when = dt.datetime.now().astimezone()
    when = when.astimezone().replace(microsecond=0)
    try:
        raw = base64.b64decode(image.split(",", 1)[1] if "," in image else image, validate=False)
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    except (ValueError, IndexError):
        img = None
    if img is None:
        print(f"upload {rid}: not an image")
        return
    try:
        res = reader.read(img, use_tesseract=not args.no_tesseract)
    except MeterNotFound as e:
        print(f"upload {rid}: no reading: {e}")
        print(f"  {live(env, img, when, None, None, f'No reading: {e}', rid)}")
        return
    print(f"upload {rid}: {res.liters} L  ({res.cubic_meters:.3f} m3)  confidence {res.confidence:.2f}")
    print(f"  {live(env, reader.centred(img), when, res.liters, res.confidence, None, rid)}")


def cmd_serve(args):
    """Waits for photos uploaded on the Live OCR page; reads each one and sends the reading back."""
    import asyncio
    import websockets

    reader = MeterReader(args.config)
    env = load_env()
    ws_url, key = live_url(env)
    topic = f"realtime:{LIVE_TOPIC}"

    async def session():
        async with websockets.connect(ws_url, max_size=8 * 1024 * 1024, ping_interval=None) as ws:
            ref = 0

            async def send(t, event, payload):
                nonlocal ref
                ref += 1
                await ws.send(json.dumps({"topic": t, "event": event, "payload": payload, "ref": str(ref), "join_ref": "1"}))

            await send(topic, "phx_join", {"config": {"broadcast": {"self": False, "ack": False},
                                                      "presence": {"key": "reader", "enabled": True},
                                                      "postgres_changes": [], "private": False},
                                           "access_token": key})
            # Tell open pages the reader is here, so they offer the upload button.
            await send(topic, "presence", {"type": "presence", "event": "track",
                                           "payload": {"role": "reader", "since": dt.datetime.now().astimezone().isoformat()}})

            async def heartbeat():
                while True:
                    await asyncio.sleep(25)
                    await send("phoenix", "heartbeat", {})

            beat = asyncio.create_task(heartbeat())
            print("waiting for photos uploaded on the Live OCR page (Ctrl+C to stop)")
            try:
                async for raw in ws:
                    msg = json.loads(raw)
                    if msg.get("event") == "phx_reply" and msg.get("payload", {}).get("status") == "error":
                        print(f"  Supabase Realtime said: {msg['payload'].get('response')}")
                    if msg.get("event") != "broadcast":
                        continue
                    inner = msg.get("payload") or {}
                    if inner.get("event") == "upload" and isinstance(inner.get("payload"), dict):
                        await asyncio.to_thread(answer_upload, reader, env, inner["payload"], args)
            finally:
                beat.cancel()

    async def forever():
        while True:
            try:
                await session()
            except (OSError, websockets.WebSocketException) as e:
                print(f"connection to Supabase lost ({e}); trying again in 5 s")
            await asyncio.sleep(5)

    try:
        asyncio.run(forever())
    except KeyboardInterrupt:
        print("stopped")


def load_env() -> dict:
    env = dict(os.environ)
    for p in (os.path.join(HERE, "..", "website", ".env"), os.path.join(HERE, "..", "website", ".env.local"),
              os.path.join(HERE, "..", ".env"), os.path.join(HERE, ".env")):
        if os.path.exists(p):
            with open(p, encoding="utf8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        env.setdefault(k.strip(), v.strip().strip("'\""))
    return env


def upload(env: dict, when: dt.datetime, liters: float) -> None:
    url = env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL")
    key = (env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_WRITE_KEY") or env.get("SUPABASE_KEY")
           or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"))
    table = env.get("SUPABASE_TABLE", "water_usage")
    if not url or not key:
        raise RuntimeError("Supabase URL or key missing from .env")
    body = json.dumps({"time_stamp": when.isoformat(), "water": int(liters)}).encode()
    req = urllib.request.Request(f"{url.rstrip('/')}/rest/v1/{table}", data=body, method="POST", headers={
        "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
        "Prefer": "return=minimal"})
    try:
        urllib.request.urlopen(req, timeout=15).close()
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        raise RuntimeError(f"Supabase refused the insert ({e.code}): {detail}") from None


def open_camera(source: str):
    cap = cv2.VideoCapture(int(source) if source.isdigit() else source)
    if not cap.isOpened():
        sys.exit(f"could not open camera {source}")
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1920)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 1080)
    return cap


def grab(cap):
    for _ in range(4):  # drop buffered frames so the picture is current
        cap.grab()
    ok, frame = cap.read()
    return frame if ok else None


def cmd_watch(args):
    reader = MeterReader(args.config)
    env = load_env() if args.upload or args.live else {}
    cap = open_camera(args.camera)
    last = None
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE) as f:
            last = json.load(f)
    print(f"watching camera {args.camera} every {args.interval}s (Ctrl+C to stop)")
    try:
        while True:
            started = time.time()
            now = dt.datetime.now().astimezone().replace(microsecond=0)  # local time with its offset, e.g. +07:00
            # Several frames per reading; the median ignores a single bad frame (glare, a hand).
            reads = []
            shown = None  # the frame shown on the Live OCR page
            for i in range(args.frames):
                frame = grab(cap)
                if frame is None:
                    continue
                shown = frame
                try:
                    res = reader.read(frame, learn=args.learn)
                except MeterNotFound:
                    continue  # meter blocked or out of view in this frame
                if res.confidence >= args.min_confidence:
                    reads.append(res)
                    shown = reader.centred(frame)  # the meter in the middle of the picture
                if i < args.frames - 1:
                    time.sleep(0.4)
            if not reads:
                print(f"{now.isoformat()}  no confident reading this time")
                if args.live and shown is not None:
                    print(f"  {live(env, shown, now, None, None, 'No confident reading this time')}")
            else:
                liters = round_liters(statistics.median(r.liters_exact for r in reads))
                conf = max(r.confidence for r in reads)
                if args.live and shown is not None:
                    print(f"  {live(env, shown, now, liters, conf)}")
                status = check_plausible(last, now, liters, args.max_flow)
                if status == "ok":
                    last = {"time": now.isoformat(), "liters": liters}
                    with open(STATE_FILE, "w") as f:
                        json.dump(last, f)
                    line = f"{now.isoformat()}  {liters} L  confidence {conf:.2f}"
                    if args.log:
                        new = not os.path.exists(args.log)
                        with open(args.log, "a", newline="") as f:
                            w = csv.writer(f)
                            if new:
                                w.writerow(["time_stamp", "water_liters", "confidence"])
                            w.writerow([now.isoformat(), liters, f"{conf:.2f}"])
                    if args.upload:
                        try:
                            upload(env, now, liters)
                            line += "  uploaded"
                        except Exception as e:  # keep watching even if the network drops
                            line += f"  upload failed: {e}"
                    print(line)
                else:
                    print(f"{now.isoformat()}  read {liters} L but {status}; ignored")
            time.sleep(max(0.0, args.interval - (time.time() - started)))
    except KeyboardInterrupt:
        print("stopped")
    finally:
        cap.release()


def check_plausible(last, now, liters, max_flow_lps) -> str:
    """A meter never runs backwards, and can't pass more than its maximum flow."""
    if last is None:
        return "ok"
    prev = float(last["liters"])
    elapsed = max(1.0, (now - dt.datetime.fromisoformat(last["time"])).total_seconds())
    if liters < prev:
        return f"that is less than the last reading ({prev:.0f} L)"
    if liters - prev > max_flow_lps * elapsed + 5:
        return f"that is a jump of {liters - prev:.0f} L in {elapsed:.0f}s, faster than the meter can run"
    return "ok"


def main():
    ap = argparse.ArgumentParser(description="Read a water meter (drums + dials) from photos or a camera.")
    ap.add_argument("--config", default=DEFAULT_CONFIG, help="calibration file (default: meter_config.json)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("read", help="read photos (default: every photo in the AquaWatch photo folder)")
    r.add_argument("images", nargs="*", help=f"photos or folders (default: {PHOTO_DIR})")
    r.add_argument("--follow", action="store_true", help="keep going: read each new photo as it appears in the folder")
    r.add_argument("--new-only", action="store_true", help="skip the photos already in the folder (with --follow)")
    r.add_argument("--log", help="append readings to this CSV file")
    r.add_argument("--upload", action="store_true", help="insert each reading into the Supabase table from ../website/.env")
    r.add_argument("--live", action="store_true", help="show each photo and its reading on the website's Live OCR page")
    r.add_argument("--min-confidence", type=float, default=0.5, help="lowest confidence to log/upload (default 0.5)")
    r.add_argument("--max-flow", type=float, default=1.0, help="most litres per second the meter can pass (default 1)")
    r.add_argument("--debug", help="save a picture showing what was read")
    r.add_argument("--json", action="store_true", help="print full details as JSON")
    r.add_argument("--no-tesseract", action="store_true", help="don't use Tesseract as a second opinion")
    r.add_argument("--time", help="when the photo was taken, e.g. '2026-11-13 09:00' (default: from the photo, "
                                  "else the file's modified time)")
    r.set_defaults(func=cmd_read)

    w = sub.add_parser("watch", help="read from a camera on a schedule")
    w.add_argument("--camera", default="0", help="camera number, or a stream URL (rtsp://, http://)")
    w.add_argument("--interval", type=float, default=30, help="seconds between readings (default 30)")
    w.add_argument("--frames", type=int, default=3, help="frames per reading; the median is used (default 3)")
    w.add_argument("--min-confidence", type=float, default=0.5)
    w.add_argument("--max-flow", type=float, default=1.0, help="most litres per second the meter can pass (default 1)")
    w.add_argument("--log", help="append readings to this CSV file")
    w.add_argument("--upload", action="store_true", help="insert each reading into the Supabase table from ../website/.env")
    w.add_argument("--live", action="store_true", help="show each reading and its frame on the website's Live OCR page")
    w.add_argument("--learn", action="store_true", help="save digits Tesseract confirms as templates")
    w.set_defaults(func=cmd_watch)

    sv = sub.add_parser("serve", help="read photos uploaded on the website's Live OCR page and send back the reading")
    sv.add_argument("--no-tesseract", action="store_true", help="don't use Tesseract as a second opinion")
    sv.set_defaults(func=cmd_serve)

    lr = sub.add_parser("learn", help="teach the real digit shapes from a photo whose drum digits you know")
    lr.add_argument("image")
    lr.add_argument("--digits", required=True, help="the digits on the drums, left to right, e.g. 0123")
    lr.set_defaults(func=cmd_learn)

    args = ap.parse_args()
    sys.stdout.reconfigure(line_buffering=True)  # show each reading straight away when watching
    try:
        args.func(args)
    except (ValueError, FileNotFoundError) as e:  # setup problems: show the message, not a traceback
        sys.exit(f"error: {e}")


if __name__ == "__main__":
    main()
