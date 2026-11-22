"""
AquaWatch meter reader: reads the water meter from photos or a camera and prints litres.

  python read_meter.py read photo.jpg [more.jpg ...] [--debug out.png] [--json]
  python read_meter.py watch --camera 0 --interval 30 [--upload] [--log readings.csv]
  python read_meter.py learn photo.jpg --digits 0123

`learn` teaches the reader the meter's real digit shapes from a photo whose drum digits you know;
the more digits it has seen, the more accurate the drums get. Tesseract also teaches it
automatically while watching (only digits it reads with high confidence that agree with the
template reading).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request

import cv2

from meter_reader import DigitTemplates, MeterReader, choose_font, extract_center_glyph, load_config, save_config, \
    MeterNotFound, round_liters, _binarize_column

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CONFIG = os.path.join(HERE, "meter_config.json")
STATE_FILE = os.path.join(HERE, ".last_reading.json")


def cmd_read(args):
    reader = MeterReader(args.config)
    for path in args.images:
        img = cv2.imread(path)
        if img is None:
            print(f"{path}: could not open image", file=sys.stderr)
            continue
        try:
            res = reader.read(img, use_tesseract=not args.no_tesseract)
        except MeterNotFound as e:
            print(f"{path}: no reading: {e}")
            continue
        if args.json:
            print(json.dumps({"image": path, **res.to_dict()}, default=float))
        else:
            drums = "".join(str(d["digit"]) for d in res.drums)
            dials = "  ".join(f"{d['name']}={d['value']:.2f}" for d in res.dials)
            print(f"{path}: {res.liters} L  ({res.cubic_meters:.3f} m3)  drums {drums}  {dials}  "
                  f"confidence {res.confidence:.2f}")
            for w in res.warnings:
                print(f"  warning: {w}")
        if args.debug:
            out = args.debug if len(args.images) == 1 else f"{os.path.splitext(args.debug)[0]}_{os.path.basename(path)}"
            cv2.imwrite(out, reader.debug_image(res))
            print(f"  debug picture: {out}")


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

def load_env() -> dict:
    env = dict(os.environ)
    for p in (os.path.join(HERE, "..", ".env"), os.path.join(HERE, "..", ".env.local"), os.path.join(HERE, ".env")):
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
    env = load_env() if args.upload else {}
    cap = open_camera(args.camera)
    last = None
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE) as f:
            last = json.load(f)
    print(f"watching camera {args.camera} every {args.interval}s (Ctrl+C to stop)")
    try:
        while True:
            started = time.time()
            now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
            # Several frames per reading; the median ignores a single bad frame (glare, a hand).
            reads = []
            for i in range(args.frames):
                frame = grab(cap)
                if frame is None:
                    continue
                try:
                    res = reader.read(frame, learn=args.learn)
                except MeterNotFound:
                    continue  # meter blocked or out of view in this frame
                if res.confidence >= args.min_confidence:
                    reads.append(res)
                if i < args.frames - 1:
                    time.sleep(0.4)
            if not reads:
                print(f"{now.isoformat()}  no confident reading this time")
            else:
                liters = round_liters(statistics.median(r.liters_exact for r in reads))
                conf = max(r.confidence for r in reads)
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

    r = sub.add_parser("read", help="read one or more photos")
    r.add_argument("images", nargs="+")
    r.add_argument("--debug", help="save a picture showing what was read")
    r.add_argument("--json", action="store_true", help="print full details as JSON")
    r.add_argument("--no-tesseract", action="store_true", help="don't use Tesseract as a second opinion")
    r.set_defaults(func=cmd_read)

    w = sub.add_parser("watch", help="read from a camera on a schedule")
    w.add_argument("--camera", default="0", help="camera number, or a stream URL (rtsp://, http://)")
    w.add_argument("--interval", type=float, default=30, help="seconds between readings (default 30)")
    w.add_argument("--frames", type=int, default=3, help="frames per reading; the median is used (default 3)")
    w.add_argument("--min-confidence", type=float, default=0.5)
    w.add_argument("--max-flow", type=float, default=1.0, help="most litres per second the meter can pass (default 1)")
    w.add_argument("--log", help="append readings to this CSV file")
    w.add_argument("--upload", action="store_true", help="insert each reading into the Supabase table from ../.env")
    w.add_argument("--learn", action="store_true", help="save digits Tesseract confirms as templates")
    w.set_defaults(func=cmd_watch)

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
