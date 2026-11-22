# AquaWatch meter reader

Reads the water meter (the number drums and the three pointer dials) from a photo or a camera and
gives the total in litres, rounded to the nearest litre. It can log each reading to a CSV file and send it to the Supabase table
the website charts.

Set up for the SANWA meter in `calibration/reference.jpg`: the drums show whole m³, and the
dials show ×0.1 m³ (100 L), ×0.01 m³ (10 L) and ×0.001 m³ (1 L) per digit.

**Calibration is automatic.** The meter is always the same, so it was calibrated once, from that
straight-on photo, kept in `calibration/`. Leave that folder as it is: if its photo is swapped,
the reader stops with a message instead of giving wrong numbers. Any new photo is found and lined up with it automatically, whatever the angle,
distance, zoom, rotation or camera. There's nothing to click.

| Photo | Reading |
| --- | --- |
| `samples/meter-photo-1.jpg` (same as the calibration photo) | 269 L |
| `samples/meter-reference.jpg` (closer, at an angle) | 313 L |

## Set up (Windows)

1. Install Tesseract (used as a second opinion on digits; the reader still works without it):

   ```bash
   winget install --id UB-Mannheim.TesseractOCR -e
   ```

2. Create the Python environment in this folder:

   ```bash
   python -m venv .venv
   .venv\Scripts\python -m pip install -r requirements.txt
   ```

## Use it

Read one or more photos:

```bash
.venv\Scripts\python read_meter.py read photo.jpg --debug check.png
```

```
photo.jpg: 269 L  (0.269 m3)  drums 0000  x0.1=2.69  x0.01=6.94  x0.001=9.37  confidence 0.98
```

Readings are rounded to the nearest litre (269.5 becomes 270). `--debug` saves a picture with what
was read drawn on it. `--json` prints every detail, including `liters_exact`, the value to 0.1 L before
rounding.

Watch a camera, reading every 30 seconds:

```bash
.venv\Scripts\python read_meter.py watch --camera 0 --interval 30 --log readings.csv
```

- `--camera` is a camera number (0, 1, …) or a stream address (`rtsp://…`, `http://…`).
- Each reading takes 3 frames and uses the middle value, so one bad frame (a hand, glare) is ignored.
- A reading is ignored if it goes backwards, or rises faster than the meter can run (`--max-flow`,
  litres per second, default 1).
- `--upload` sends each reading to Supabase as `time_stamp` and `water` (whole litres), using
  `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` and a key from `../.env`. Inserting usually needs a key
  allowed to write: set `SUPABASE_SERVICE_ROLE_KEY` (keep it out of the website's code), or add an
  insert policy for the anon key.
- `--learn` saves digits Tesseract confirms as templates, so drum reading keeps improving.
- If the meter is blocked or out of view in a frame, that frame is skipped.

## Photo tips

- Any angle works, but straight on is best; very steep angles (over about 60°) can hide digits
  behind the window frame.
- Fill a good part of the picture with the meter. If it's small, the reading still works but
  warns you to move closer.
- Avoid a bright reflection right over a pointer.
- If a photo doesn't show the meter clearly, you get "no reading" instead of a wrong number.

## Calibrating a different meter

Only needed for a different meter model; `calibrate.py` refuses to replace the existing calibration
unless you add `--force`. Take a clear, straight-on photo, then:

```bash
.venv\Scripts\python calibrate.py reference.jpg --out other_meter.json
```

1. Drag a box around the black number window and press Enter.
2. For each dial, biggest first: click the middle of the hub, the hub's edge, the "0" mark, then the
   "1" mark. Clicking 0 then 1 tells it which way that dial turns, so anticlockwise dials work too.
3. Click the leak star's middle and edge, or press Enter to skip.
4. Type the digits shown on the drums (this teaches it the meter's real digit shapes).

Use it with `--config other_meter.json`, and check the result with
`read reference.jpg --debug check.png`.

To teach more digit shapes later, from a photo where you can read the drums:

```bash
.venv\Scripts\python read_meter.py learn photo.jpg --digits 0123
```

## How it reads

1. **Find and line up** (automatic calibration): fixed details of the meter (ring, printing, dial
   numbers; not the pointers or drums) are matched with the reference photo using AKAZE features
   (ORB as a backup), at several zoom levels. That gives the angle, distance and rotation. ECC image
   alignment then refines it to a fraction of a pixel. Finally it checks that the lined-up photo
   really looks like the meter, and gives no reading if it doesn't.
2. **Dials**: on each dial, the pointer's pivot is found (the middle of its round body), then the tip
   direction is measured by how far pointer-white colour reaches unbroken from the body. This ignores
   reflections and unevenly lit hubs, and works on faint, thin tips.
3. **Dials together**: the dials are geared, so each sits at digit + (dial below)/10. All
   combinations are scored at once and the one where all three pointers agree best wins. A clear
   pointer corrects an unclear one.
4. **Drums**: each drum is compared against a strip of digit shapes (…8, 9, 0, 1…). The dial below
   says exactly how far the drum should be rolled, so a half-turned digit (e.g. between 3 and 4) is
   read correctly. The last drum rolls with the ×0.1 dial; the others only turn while the drum below
   goes from 9 to 0. Tesseract adds its vote when a digit sits squarely in the window.

Settings are in `meter_config.json` (positions are in reference-photo pixels). Learned digit shapes
are in `templates/`.

## Test

Real photos whose readings were checked on the meter itself (both currently read correctly):

```bash
.venv\Scripts\python tests\real_photos_test.py
```

When you check another photo against the real meter, add it to `CONFIRMED` in that file.

Synthetic photos with known readings:

```bash
.venv\Scripts\python tests\synthetic_test.py --cases 150
.venv\Scripts\python tests\synthetic_test.py --cases 150 --camera
.venv\Scripts\python tests\synthetic_test.py --cases 60 --ccw
```

This makes photos with known readings from the reference photo. It turns the real dials to random
positions and paints random numbers on the drums in a different font (including half-rolled ones
around 999.9 → 1000). `--camera` also tilts, zooms, shifts and re-lights the picture; `--ccw` makes
the dials turn anticlockwise. Current results: 358 of 360 readings right to the litre, and all 360 within 1 L. The two misses
were true values within 0.07 L of a half-litre (e.g. 381.50 read as 381), where rounding can go
either way. Before rounding, the median error is about 0.03 L.

It also reads 269 L from the reference photo turned to any angle (up to upside down), zoomed from
×0.35 to ×3, tilted side-on, placed small in a 4000-pixel phone photo or a wide shot, or off to
one side, and refuses a picture with no meter in it.

These are synthetic photos made from real ones. More real photos at different readings are the
best check.
