"""
Checks the reader isn't thrown by changes you can't see: each confirmed real photo is re-saved at
different JPEG qualities, given faint noise, slightly resized, brightened or shifted, and must
still read the litres confirmed on the meter. Camera frames differ from each other in just these
ways, so a reader that passes this gives the same answer frame after frame.

  python tests/jitter_test.py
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


def jpeg(img, q):
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, q])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


def variants(img: np.ndarray):
    """(name, image) pairs: each a small change a camera or a re-save could make."""
    rng = np.random.default_rng(7)
    h, w = img.shape[:2]
    for q in (98, 95, 90, 85, 75):
        yield f"re-saved JPEG q{q}", jpeg(img, q)
    for i, sigma in enumerate((1.0, 2.0, 2.0, 3.0)):
        noise = rng.normal(0, sigma, img.shape)
        yield f"noise {sigma:g} #{i + 1}", np.clip(img + noise, 0, 255).astype(np.uint8)
    for s in (0.97, 0.985, 1.015, 1.03):
        yield f"resized x{s:g}", cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    for g in (0.92, 1.08):
        yield f"brightness x{g:g}", np.clip(img.astype(np.float32) * g, 0, 255).astype(np.uint8)
    for dx, dy in ((3, 0), (0, 3), (-2, 2)):
        M = np.float32([[1, 0, dx], [0, 1, dy]])
        yield f"shifted {dx},{dy}px", cv2.warpAffine(img, M, (w, h), borderMode=cv2.BORDER_REPLICATE)
    yield "slight blur", cv2.GaussianBlur(img, (3, 3), 0.6)


def main() -> int:
    reader = MeterReader(os.path.join(ROOT, "meter_config.json"))
    total = wrong = 0
    started = time.time()
    for rel, expected in CONFIRMED.items():
        img = cv2.imread(os.path.join(ROOT, rel))
        got_all = []
        for name, v in variants(img):
            total += 1
            try:
                got = reader.read(v, use_tesseract=False).liters
            except MeterNotFound:
                got = None
            got_all.append(got)
            if got != expected:
                wrong += 1
                print(f"WRONG  {rel}  {name}: read {got} L, meter shows {expected} L")
        print(f"{rel}: {sum(g == expected for g in got_all)}/{len(got_all)} right "
              f"(readings seen: {sorted(set(g for g in got_all if g is not None))})")
    print(f"{total - wrong} of {total} changed photos read correctly ({time.time() - started:.0f}s)")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
