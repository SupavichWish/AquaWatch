"""
One-time setup for a camera + meter: click a few points on a reference photo.

  python calibrate.py reference.jpg [--drums 4] [--dials 100,10,1]

Steps (instructions also appear in the window title):
  1. Drag a box around the number window (the black drums), press Enter.
  2. For each dial, biggest first (x0.1, x0.01, x0.001), click four points:
       the middle of the hub, the hub's edge, the "0" mark, the "1" mark.
     Clicking 0 then 1 tells the reader which way that dial turns, so dials that turn
     anticlockwise, or a meter mounted at any angle, read correctly.
  3. Optionally click the leak indicator (the little star wheel), or press Enter to skip.
  4. Type the digits shown on the drums; these teach the reader the meter's real digit shapes.

Saves meter_config.json next to this script. Take the reference photo with the camera in its final
position; later photos are aligned to it automatically if the camera shifts a little.
"""
from __future__ import annotations

import argparse
import math
import os
import shutil

import cv2
import numpy as np

from meter_reader import DigitTemplates, angle_cw_from_up, choose_font, extract_center_glyph, file_md5, save_config, \
    _binarize_column

HERE = os.path.dirname(os.path.abspath(__file__))


def measure_drums(gray: np.ndarray, rect: tuple[int, int, int, int], n: int) -> dict:
    """Splits the number window into drums and measures the digits sitting in it."""
    x, y, w, h = rect
    win = gray[y:y + h, x:x + w]
    obs = _binarize_column(win)
    b = (obs > 0.5).astype(np.uint8)
    cnt, lab, st, cen = cv2.connectedComponentsWithStats(b)
    # Glyphs: tall blobs not touching the top or bottom of the window.
    glyphs = [(st[i], cen[i]) for i in range(1, cnt)
              if st[i][3] > h * 0.3 and st[i][1] > 0 and st[i][1] + st[i][3] < h and st[i][4] > 30]
    glyphs.sort(key=lambda g: g[0][0])
    heights = sorted(g[0][3] for g in glyphs)
    glyph_h = int(np.median(heights)) if heights else int(h * 0.55)
    # Line where a digit sits when the drum is exactly on a number: the most common glyph centre.
    centers = sorted(g[1][1] for g in glyphs)
    line_y = float(np.median(centers)) + y if centers else y + h / 2

    col_w = w / n
    columns = []
    for i in range(n):
        cx0, cx1 = x + i * col_w, x + (i + 1) * col_w
        inside = [g for g in glyphs if cx0 <= g[1][0] + x < cx1]
        gcx = float(inside[0][1][0] + x) if inside else (cx0 + cx1) / 2
        col = {"x0": int(round(cx0)) + 1, "x1": int(round(cx1)) - 1, "y0": y + 2, "y1": y + h - 2,
               "glyph_cx": round(gcx, 1)}
        if inside and abs(inside[0][1][1] + y - line_y) < glyph_h * 0.15:
            col["line_y"] = round(float(inside[0][1][1] + y), 1)
        columns.append(col)
    return {
        "liters_per_unit": 1000,
        "glyph_height": glyph_h,
        # Spacing between digits on a drum; ~1.16 x digit height on common meters. Measured if two
        # digits are visible in one drum (one rolling in below another).
        "pitch": measure_pitch(glyphs, glyph_h),
        "line_y": round(line_y, 1),
        "carry": ["step"] * (n - 1) + ["continuous"],
        "columns": columns,
    }


def measure_pitch(glyphs, glyph_h) -> float:
    by_col = {}
    for st, c in glyphs:
        by_col.setdefault(round(c[0] / max(glyph_h * 0.8, 1)), []).append(c[1])
    gaps = [abs(a - b) for ys in by_col.values() if len(ys) >= 2 for a, b in zip(ys, ys[1:])]
    return round(float(np.median(gaps)), 1) if gaps else round(glyph_h * 1.16, 1)


def dial_from_clicks(name, liters, center, edge, zero, one) -> dict:
    """Center, hub edge, '0' mark and '1' mark → the dial's settings."""
    cx, cy = center
    r = math.hypot(edge[0] - cx, edge[1] - cy)
    a0 = angle_cw_from_up(zero[0] - cx, zero[1] - cy)
    a1 = angle_cw_from_up(one[0] - cx, one[1] - cy)
    clockwise = ((a1 - a0) % 360) < 180
    return {"name": name, "liters_per_digit": liters, "center": [round(cx, 1), round(cy, 1)],
            "hub_radius": round(r, 1), "zero_angle": round(a0, 1),
            "direction": "clockwise" if clockwise else "counterclockwise"}


class Clicker:
    def __init__(self, img, win="calibrate"):
        self.img, self.win, self.points = img, win, []
        cv2.namedWindow(win, cv2.WINDOW_NORMAL)
        cv2.setMouseCallback(win, self._on)

    def _on(self, event, x, y, *_):
        if event == cv2.EVENT_LBUTTONDOWN:
            self.points.append((x, y))

    def ask(self, prompt: str, count: int, allow_skip=False):
        self.points = []
        print(prompt)
        cv2.setWindowTitle(self.win, prompt)
        while len(self.points) < count:
            view = self.img.copy()
            for p in self.points:
                cv2.drawMarker(view, p, (0, 0, 255), cv2.MARKER_CROSS, 18, 2)
            cv2.imshow(self.win, view)
            k = cv2.waitKey(30)
            if allow_skip and k in (13, 10, 27):
                return None
        return self.points[:count]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("reference")
    ap.add_argument("--drums", type=int, default=4, help="number of drums in the window (default 4)")
    ap.add_argument("--dials", default="100,10,1", help="litres per digit of each dial, biggest first")
    ap.add_argument("--out", default=os.path.join(HERE, "meter_config.json"))
    ap.add_argument("--force", action="store_true", help="replace the existing calibration")
    args = ap.parse_args()
    if os.path.exists(args.out) and not args.force:
        raise SystemExit(
            "This meter is already calibrated, and photos from any angle or distance are lined up\n"
            "with it automatically, so you don't need to calibrate again. Just run:\n"
            "  python read_meter.py read your-photo.jpg\n"
            "Only calibrate again for a different meter, using --force (or --out other.json).")

    img = cv2.imread(args.reference)
    if img is None:
        raise SystemExit(f"could not open {args.reference}")
    os.makedirs(os.path.join(HERE, "calibration"), exist_ok=True)
    # The calibration photo lives in calibration/, apart from the photos you read, and is named after
    # its own calibration file, so a second calibration never overwrites the first one's photo.
    stem = os.path.splitext(os.path.basename(args.out))[0]
    ref_rel = os.path.join("calibration", f"{stem}-reference" + os.path.splitext(args.reference)[1])
    if os.path.abspath(args.reference) != os.path.abspath(os.path.join(HERE, ref_rel)):
        shutil.copy(args.reference, os.path.join(HERE, ref_rel))
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    print("1. Drag a box tightly around the black number window, then press Enter.")
    rect = cv2.selectROI("calibrate", img, showCrosshair=False)
    drums = measure_drums(gray, tuple(int(v) for v in rect), args.drums)

    clicker = Clicker(img)
    dials = []
    for liters in [float(v) for v in args.dials.split(",")]:
        name = f"x{liters / 1000:g}"
        pts = clicker.ask(f"2. Dial {name}: click hub middle, hub edge, the 0 mark, the 1 mark", 4)
        dials.append(dial_from_clicks(name, liters, *pts))
    leak = clicker.ask("3. Click the leak star wheel's middle, then its edge (Enter to skip)", 2, allow_skip=True)
    cv2.destroyAllWindows()

    cfg = {"reference_image": ref_rel.replace("\\", "/"), "reference_md5": file_md5(os.path.join(HERE, ref_rel)),
           "drums": drums, "dials": dials}
    if leak:
        (lx, ly), (ex, ey) = leak
        cfg["leak_indicator"] = [lx, ly, int(math.hypot(ex - lx, ey - ly)) + 2]

    shown = input(f"4. Type the {args.drums} digits on the drums, left to right (Enter to skip): ").strip()
    if len(shown) == args.drums and shown.isdigit():
        cfg["reference_reading"] = shown
        learned = {}
        for c, d in zip(drums["columns"], shown):
            obs = _binarize_column(gray[c["y0"]:c["y1"], c["x0"]:c["x1"]])
            g = extract_center_glyph(obs, c.get("line_y", drums["line_y"]) - c["y0"], drums["glyph_height"])
            if g is not None:
                DigitTemplates.save_learned(int(d), g)
                learned.setdefault(int(d), []).append(g)
        name, stroke, ws = choose_font(drums["glyph_height"], learned)
        if name:
            cfg["font"] = {"name": name, "stroke": stroke, "width_scale": round(ws, 3)}
    save_config(cfg, args.out)
    print(f"saved {args.out}. Check it with:  python read_meter.py read {args.reference} --debug check.png")


if __name__ == "__main__":
    main()
