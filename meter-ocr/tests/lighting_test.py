"""
Checks the reader under different lighting: each confirmed real photo is made darker, brighter,
lower in contrast, warmer or cooler in colour, lit from one side, partly shadowed, given a glare
spot, or made dim and grainy like a phone photo in a dark cupboard. Each must still read the
litres confirmed on the meter, or, where light has burnt a dial white so its pointer truly can't be
seen, say so with a low confidence instead of giving a confident wrong number.

  python tests/lighting_test.py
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


def clip8(x):
    return np.clip(x, 0, 255).astype(np.uint8)


def lighting(img: np.ndarray):
    """(name, image) pairs, mildest to harshest within each kind."""
    f = img.astype(np.float32)
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    rng = np.random.default_rng(3)
    for g in (0.7, 0.5, 0.35):
        yield f"darker x{g:g}", clip8(f * g)
    for g in (1.25, 1.5):
        yield f"brighter x{g:g}", clip8(f * g)
    for gamma in (0.6, 1.6):
        yield f"gamma {gamma:g}", clip8(255 * (f / 255) ** gamma)
    for c in (0.6, 0.4):
        yield f"low contrast x{c:g}", clip8((f - 128) * c + 128)
    yield "warm light (yellow)", clip8(f * np.float32([0.75, 0.95, 1.15]))
    yield "cool light (blue)", clip8(f * np.float32([1.15, 1.0, 0.8]))
    for lo in (0.6, 0.35):
        ramp = lo + (1 - lo) * xx / w  # lit from the right, dim on the left
        yield f"side light (left x{lo:g})", clip8(f * ramp[..., None])
    vign = 1 - 0.6 * (((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2) / 2
    yield "vignette (dark corners)", clip8(f * vign[..., None])
    for frac, depth in ((0.5, 0.55), (0.62, 0.45)):
        # A soft-edged shadow over the lower part of the picture (a hand, a pipe, the lid).
        edge = np.clip((yy - h * frac) / 40 + 0.5, 0, 1)
        yield f"shadow over lower part ({1 - depth:.0%} darker)", clip8(f * (1 - (1 - depth) * edge)[..., None])
    for cx, cy, r in ((0.6, 0.45, 120), (0.5, 0.55, 90)):
        spot = np.exp(-(((xx - w * cx) ** 2 + (yy - h * cy) ** 2) / (2 * r ** 2)))
        yield f"glare spot at {cx:g},{cy:g}", clip8(f + 140 * spot[..., None])
    for g, sigma in ((0.35, 6), (0.25, 9)):
        dim = f * g + rng.normal(0, sigma, img.shape)
        ok, enc = cv2.imencode(".jpg", clip8(dim), [cv2.IMWRITE_JPEG_QUALITY, 80])
        yield f"dim and grainy x{g:g}", cv2.imdecode(enc, cv2.IMREAD_COLOR)


def main() -> int:
    reader = MeterReader(os.path.join(ROOT, "meter_config.json"))
    total = wrong = 0
    started = time.time()
    save = "--save" in sys.argv
    for rel, expected in CONFIRMED.items():
        img = cv2.imread(os.path.join(ROOT, rel))
        for name, v in lighting(img):
            total += 1
            try:
                res = reader.read(v, use_tesseract=False)
                got, conf = res.liters, res.confidence
            except MeterNotFound:
                got, conf = None, 0.0
            ok = got == expected
            # A wrong reading the reader itself marks as untrustworthy (below the 0.5 that 'watch'
            # needs) is handled: it won't be saved. Only a confident wrong reading fails.
            flagged = not ok and conf < 0.5
            wrong += not ok and not flagged
            tag = "OK     " if ok else "FLAGGED" if flagged else "WRONG  "
            print(f"{tag}  {os.path.basename(rel):22s} {name:34s} "
                  f"{'no reading' if got is None else f'{got} L'}  (confidence {conf:.2f})")
            if save and not ok:
                os.makedirs(os.path.join(HERE, "failures"), exist_ok=True)
                cv2.imwrite(os.path.join(HERE, "failures", f"light_{os.path.basename(rel)}_{name.replace(' ', '_')}.jpg"), v)
    print(f"{total - wrong} of {total} lighting changes read correctly or flagged as unreadable, "
          f"{wrong} read wrong with confidence ({time.time() - started:.0f}s)")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
