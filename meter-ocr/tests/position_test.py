"""
Checks the reader finds the meter wherever it is in the picture: each confirmed real photo is
shrunk and placed in every corner, on every edge and in the middle of a bigger picture (a wide
camera shot or a phone photo), and must still read the litres confirmed on the meter. It also
checks a meter partly cut off by the picture's edge, where the right answer is either the true
reading or "no reading", never a confident wrong number.

  python tests/position_test.py
"""
from __future__ import annotations

import os
import sys
import time

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)
from meter_reader import MeterNotFound, MeterReader  # noqa: E402
from real_photos_test import CONFIRMED  # noqa: E402

PLACES = {
    "top left": (0.0, 0.0), "top": (0.5, 0.0), "top right": (1.0, 0.0),
    "left": (0.0, 0.5), "middle": (0.5, 0.5), "right": (1.0, 0.5),
    "bottom left": (0.0, 1.0), "bottom": (0.5, 1.0), "bottom right": (1.0, 1.0),
}
CANVASES = {  # (width, height, size of the photo as a share of the canvas height)
    "wide camera 1920x1080": (1920, 1080, 0.75),
    "phone photo 3000x4000": (3000, 4000, 0.45),
}


def background(w, h, rng):
    """A plain wall-ish background with texture, so the meter is the only thing to find."""
    noise = rng.normal(0, 1, (h // 8 + 1, w // 8 + 1)).astype(np.float32)
    tex = cv2.resize(cv2.GaussianBlur(noise, (0, 0), 3), (w, h)) * 25 + 120
    grain = rng.normal(0, 4, (h, w))
    bg = np.clip(tex + grain, 0, 255).astype(np.uint8)
    return cv2.cvtColor(bg, cv2.COLOR_GRAY2BGR)


def place(img, canvas, fx, fy, share, margin=0.02):
    H, W = canvas.shape[:2]
    s = H * share / img.shape[0]
    small = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    h, w = small.shape[:2]
    m = int(min(W, H) * margin)
    x = int(m + fx * (W - w - 2 * m))
    y = int(m + fy * (H - h - 2 * m))
    out = canvas.copy()
    out[y:y + h, x:x + w] = small
    return out


def cut_off(img, side, share):
    """The meter partly out of the picture: drop `share` of the photo on one side."""
    h, w = img.shape[:2]
    return {"left": img[:, int(w * share):], "right": img[:, :w - int(w * share)],
            "top": img[int(h * share):], "bottom": img[:h - int(h * share)]}[side]


def main() -> int:
    reader = MeterReader(os.path.join(ROOT, "meter_config.json"))
    rng = np.random.default_rng(5)
    total = bad = 0
    started = time.time()
    for rel, expected in CONFIRMED.items():
        img = cv2.imread(os.path.join(ROOT, rel))
        cases = []
        for cname, (W, H, share) in CANVASES.items():
            canvas = background(W, H, rng)
            for pname, (fx, fy) in PLACES.items():
                cases.append((f"{cname}, {pname}", place(img, canvas, fx, fy, share), False))
        # Smaller and smaller in the top-right corner of a wide shot: read correctly, or (once the
        # meter is too small to read) no reading, never a confident wrong number.
        canvas = background(1920, 1080, rng)
        for share in (0.45, 0.35, 0.31, 0.28, 0.25, 0.22, 0.17):
            cases.append((f"top right, {share:.0%} of a 1080p frame", place(img, canvas, 1.0, 0.0, share), True))
        for side in ("left", "right", "top", "bottom"):
            for share in (0.15, 0.3):
                cases.append((f"cut off {share:.0%} at the {side}", cut_off(img, side, share), True))
        for name, v, may_refuse in cases:
            total += 1
            try:
                res = reader.read(v, use_tesseract=False)
                got, conf = res.liters, res.confidence
            except MeterNotFound:
                got, conf = None, 0.0
            if got == expected:
                tag = "OK     "
            elif got is None or conf < 0.5:
                tag = "NO READ" if got is None else "FLAGGED"
                bad += not may_refuse  # a whole meter in view should always be read
            else:
                tag = "WRONG  "
                bad += 1
            print(f"{tag}  {os.path.basename(rel):22s} {name:40s} "
                  f"{'no reading' if got is None else f'{got} L'}  (confidence {conf:.2f})")
    print(f"{total - bad} of {total} placements handled correctly ({time.time() - started:.0f}s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
