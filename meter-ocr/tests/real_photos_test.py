"""
Checks the reader against real photos whose readings were confirmed on the meter itself.
Add a line to CONFIRMED whenever you check another photo against the real meter.

  python tests/real_photos_test.py
"""
from __future__ import annotations

import os
import sys

import cv2

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
from meter_reader import MeterReader  # noqa: E402

# photo (relative to meter-ocr/) -> litres confirmed on the meter
CONFIRMED = {
    "samples/meter-photo-1.jpg": 269,    # the calibration photo, straight on
    "samples/meter-reference.jpg": 313,  # closer and at an angle, confirmed 2026-11-22
}


def main() -> int:
    reader = MeterReader(os.path.join(ROOT, "meter_config.json"))
    failed = 0
    for rel, expected in CONFIRMED.items():
        img = cv2.imread(os.path.join(ROOT, rel))
        if img is None:
            print(f"MISSING  {rel}")
            failed += 1
            continue
        got = reader.read(img).liters
        ok = got == expected
        failed += not ok
        print(f"{'OK  ' if ok else 'FAIL'}     {rel}: read {got} L, meter shows {expected} L")
    print(f"{len(CONFIRMED) - failed} of {len(CONFIRMED)} real photos read correctly")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
