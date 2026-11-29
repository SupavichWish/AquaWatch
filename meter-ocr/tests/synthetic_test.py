"""
Stress test: makes synthetic meter photos from the reference photo with known readings, then
checks the reader gets them right.

For each case it picks a random total (litres), then
  - rotates each dial's real pointer to the matching angle,
  - repaints the drums with that number (half-rolled when the meter is mid-carry), using a
    DIFFERENT font from the reader's fallback templates, plus blur and noise,
  - optionally moves the "camera": rotation, zoom, shift, perspective, brightness, JPEG.

  python tests/synthetic_test.py [--cases 150] [--camera] [--ccw] [--seed 1] [--save-failures]
"""
from __future__ import annotations

import argparse
import math
import os
import sys
import time

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
from meter_reader import MeterReader, load_config, render_digit, _find_font, read_dial, _refine_hub, round_liters, decode_dials  # noqa: E402

TEST_FONT = "ARIALNB.TTF"  # deliberately not the reader's fallback font


def wheel_positions(liters: float, n_drums: int):
    """Continuous positions of every wheel for a total, as a real meter would show them."""
    dials = [(liters / 100) % 10, (liters / 10) % 10, liters % 10]
    m3 = liters / 1000
    drums = []
    for i in range(n_drums):  # i = 0 is the units drum (rightmost)
        if i == 0:
            drums.append(m3 % 10)  # geared to the x0.1 dial: rolls continuously
        else:
            digit = math.floor(m3 / 10 ** i) % 10
            # Turns only while the drum just below is visibly rolling from 9 to 0.
            drums.append(digit + max(0.0, drums[-1] - 9.0))
    return list(reversed(drums)), dials


def set_dial(img, dial_cfg, current_angle, pivot, target_value, ccw=False):
    """Turns the real pointer to `target_value` by rotating the whole dial as one piece (pointer,
    hub, rim and printed numbers) about the hub's centre. Nothing inside the hub gets a seam, and
    the pointer keeps its real look, shadow and faint tip. The reader never looks at the printed
    numbers (it uses the calibrated zero), so this is the same as the pointer having moved."""
    cx, cy = dial_cfg.get("_hub", dial_cfg["center"])
    r = dial_cfg["hub_radius"]
    zero = dial_cfg.get("zero_angle", 0)
    sign = -1 if ccw else 1
    target_angle = (zero + sign * target_value * 36) % 360
    rot = -(target_angle - current_angle)  # OpenCV: positive = anticlockwise
    R = r * 1.45  # hub, rim and the ring of numbers, stopping short of the neighbouring dials
    pad = int(R + 6)
    x0, y0 = int(cx) - pad, int(cy) - pad
    roi = img[y0:y0 + 2 * pad, x0:x0 + 2 * pad]
    M = cv2.getRotationMatrix2D((cx - x0, cy - y0), rot, 1.0)
    rotated = cv2.warpAffine(roi, M, (roi.shape[1], roi.shape[0]), flags=cv2.INTER_CUBIC,
                             borderMode=cv2.BORDER_REFLECT)
    yy, xx = np.mgrid[0:roi.shape[0], 0:roi.shape[1]]
    d = np.hypot(xx - (cx - x0), yy - (cy - y0))
    a = np.clip((R - d) / 3.0, 0, 1)[..., None]
    img[y0:y0 + 2 * pad, x0:x0 + 2 * pad] = np.clip(roi * (1 - a) + rotated * a, 0, 255).astype(np.uint8)
    return img


def paint_drums(img, cfg, positions, rng):
    d = cfg["drums"]
    font = _find_font(TEST_FONT)
    h = d["glyph_height"]
    glyphs = {k: render_digit(font, k, h, 1) for k in range(10)}
    for col, p in zip(d["columns"], positions):
        x0, y0, x1, y1 = col["x0"], col["y0"], col["x1"], col["y1"]
        region = img[y0:y1, x0:x1]
        dark = np.percentile(region.reshape(-1, 3), 15, axis=0)
        light = np.percentile(region.reshape(-1, 3), 99, axis=0)
        canvas = np.zeros((y1 - y0, x1 - x0), np.float32)
        line = col.get("line_y", d["line_y"]) - y0
        for k in range(math.floor(p) - 2, math.floor(p) + 3):
            g = glyphs[k % 10]
            gy = line + (k - p) * d["pitch"] - g.shape[0] / 2
            gx = col.get("glyph_cx", (x0 + x1) / 2) - x0 - g.shape[1] / 2
            M = np.float32([[1, 0, gx], [0, 1, gy]])
            np.maximum(canvas, cv2.warpAffine(g, M, (canvas.shape[1], canvas.shape[0])), out=canvas)
        canvas = cv2.GaussianBlur(canvas, (3, 3), 0.8)
        mix = canvas[..., None]
        painted = dark * (1 - mix) + light * mix + rng.normal(0, 4, region.shape)
        img[y0:y1, x0:x1] = np.clip(painted, 0, 255).astype(np.uint8)
    return img


def move_camera(img, rng):
    h, w = img.shape[:2]
    ang = rng.uniform(-12, 12)
    scale = rng.uniform(0.85, 1.1)
    M = cv2.getRotationMatrix2D((w / 2, h / 2), ang, scale)
    M[:, 2] += rng.uniform(-40, 40, 2)
    out = cv2.warpAffine(img, M, (w, h), borderMode=cv2.BORDER_REFLECT)
    # A little perspective (camera not square-on).
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = src + rng.uniform(-25, 25, (4, 2)).astype(np.float32)
    out = cv2.warpPerspective(out, cv2.getPerspectiveTransform(src, dst), (w, h), borderMode=cv2.BORDER_REFLECT)
    out = cv2.convertScaleAbs(out, alpha=rng.uniform(0.8, 1.2), beta=rng.uniform(-25, 25))
    ok, enc = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, int(rng.uniform(60, 90))])
    return cv2.imdecode(enc, cv2.IMREAD_COLOR)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", type=int, default=150)
    ap.add_argument("--camera", action="store_true", help="also move/tilt the camera and change lighting")
    ap.add_argument("--ccw", action="store_true", help="make every dial turn anticlockwise")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--save-failures", action="store_true")
    args = ap.parse_args()

    cfg_path = os.path.join(ROOT, "meter_config.json")
    cfg = load_config(cfg_path)
    if args.ccw:
        for d in cfg["dials"]:
            d["direction"] = "counterclockwise"
        tmp = os.path.join(HERE, "_ccw_config.json")
        import json
        with open(tmp, "w") as f:
            json.dump({k: v for k, v in cfg.items() if not k.startswith("_")} | {"reference_image": os.path.join(
                ROOT, cfg["reference_image"])}, f)
        cfg_path = tmp
    reader = MeterReader(cfg_path)
    ref = reader.reference.copy()
    gray = cv2.cvtColor(ref, cv2.COLOR_BGR2GRAY)
    # Where each real pointer points now, and its pivot, so it can be rotated to any value. The angle
    # is the confirmed one (the dials decoded together on the calibration photo, 269 L), not one
    # pointer's own reading, which can be several degrees out; otherwise every test picture would
    # carry that error and only a reader with the same error would pass.
    clockwise_cfg = load_config(os.path.join(ROOT, "meter_config.json"))
    current = [read_dial(gray, d) for d in clockwise_cfg["dials"]]
    decode_dials(current)
    for cur in current:
        cur.angle = (cur._zero + cur._sign * cur.raw * 36.0) % 360.0
    for d in cfg["dials"]:
        d["_hub"] = _refine_hub(gray, *d["center"], d["hub_radius"])[:2]

    rng = np.random.default_rng(args.seed)
    n_drums = len(cfg["drums"]["columns"])
    errors, exact_err, worst, started = [], [], [], time.time()
    for i in range(args.cases):
        # Mix of fully random totals and totals near a carry (…999.x), the hardest moments.
        if i % 3 == 0:
            base = rng.integers(0, 10 ** n_drums) * 1000 + rng.choice([999, 990, 900, 0, 1])
            liters = float(base + rng.uniform(0, 1))
        else:
            liters = float(rng.uniform(0, 10 ** n_drums * 1000))
        drums, dials = wheel_positions(liters, n_drums)
        img = ref.copy()
        for dcfg, cur, val in zip(cfg["dials"], current, dials):
            set_dial(img, dcfg, cur.angle, cur.center, val, ccw=args.ccw)
        paint_drums(img, cfg, drums, rng)
        if args.camera:
            img = move_camera(img, rng)
        res = reader.read(img, use_tesseract=True)
        expected = round_liters(liters)
        err = res.liters - expected
        errors.append(err)
        exact_err.append(res.liters_exact - liters)
        if err != 0:
            worst.append((liters, res.liters, [round(d, 2) for d in drums], [round(d, 2) for d in dials],
                          [round(d["raw"], 2) for d in res.drums], [round(d["raw"], 2) for d in res.dials]))
            if args.save_failures:
                os.makedirs(os.path.join(HERE, "failures"), exist_ok=True)
                cv2.imwrite(os.path.join(HERE, "failures", f"case{i}_{liters:.1f}_read{res.liters}.jpg"),
                            reader.debug_image(res))

    e = np.abs(np.array(errors))
    print(f"{args.cases} cases{' with camera movement' if args.camera else ''}"
          f"{' (anticlockwise dials)' if args.ccw else ''} in {time.time() - started:.0f}s")
    x = np.abs(np.array(exact_err))
    print(f"  right to the litre: {(e == 0).mean():.1%}   within 1 L: {(e <= 1).mean():.1%}   "
          f"(before rounding: median error {np.median(x):.2f} L)")
    for w in worst[:10]:
        print(f"  WRONG true {w[0]:.1f} read {w[1]}  drums true {w[2]} read {w[4]}  dials true {w[3]} read {w[5]}")


if __name__ == "__main__":
    main()
