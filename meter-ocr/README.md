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
photo.jpg: 2026-11-13T09:00:30+07:00  269 L  (0.269 m3)  drums 0000  x0.1=2.69  x0.01=6.94  x0.001=9.37  confidence 0.98  (time from photo)
```

With no photos named, `read` reads every photo in the ESP32's folder, `photos/esp32` at the top of the AquaWatch folder
(set the `AQUAWATCH_PHOTOS` environment variable to use another folder). Folders can also be named
directly. To keep reading each new photo as the ESP32 saves it:

```bash
.venv\Scripts\python read_meter.py read --follow --new-only --log readings.csv
```

`--log` and `--upload` (into Supabase, like `watch --upload`) only record readings with confidence
of at least 0.5 that make sense: never lower than the last reading, and never faster than the meter
can run (`--max-flow`, litres per second).

Readings are rounded to the nearest litre (269.5 becomes 270). `--debug` saves a picture with what
was read drawn on it. `--json` prints every detail, including `time_stamp`, `time_source` and
`liters_exact` (the value to 0.1 L before rounding).

Each reading has a timestamp (ISO 8601 with the timezone, the same format as the `time_stamp`
column in Supabase). For a photo it is when the photo was taken:

1. for ESP32 photos, the file name: `aquawatch_20261129_002026_290003_000001.jpg` is
   29 Nov 2026, 00:20:26.290003 (this computer's timezone), photo number 1 of that run;
2. otherwise the camera's own time stored in the photo (EXIF `DateTimeOriginal`; with its timezone
   if the camera saved one, otherwise this computer's timezone);
3. otherwise a date and time anywhere in the file name (`..._20261127_223215...`);
4. otherwise (photos sent through chat apps usually lose their EXIF), the file's last-modified time;
5. or set it yourself: `--time "2026-11-13 09:00"`.

ESP32 photos are shown by their number (`#12: 2026-11-29T00:20:59.582412+07:00 ...`). If numbers
are skipped the reader says how many photos are missing, and if they start again at 1 it notes
that the camera restarted. `--json` and `--log` include `photo_number`.

The end of each line says which one was used. When watching a camera, the timestamp is the moment
the frames were grabbed, in this computer's timezone.

Watch a camera, reading every 30 seconds:

```bash
.venv\Scripts\python read_meter.py watch --camera 0 --interval 30 --log readings.csv
```

- `--camera` is a camera number (0, 1, …) or a stream address (`rtsp://…`, `http://…`).
- Each reading takes 3 frames and uses the middle value, so one bad frame (a hand, glare) is ignored.
- A reading is ignored if it goes backwards, or rises faster than the meter can run (`--max-flow`,
  litres per second, default 1).
- `--upload` sends each reading to Supabase as `time_stamp` and `water` (whole litres), using
  `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` and a key from `../website/.env`. Inserting usually needs a key
  allowed to write: set `SUPABASE_SERVICE_ROLE_KEY` (keep it out of the website's code), or add an
  insert policy for the anon key.
- `--learn` saves digits Tesseract confirms as templates, so drum reading keeps improving.
- If the meter is blocked or out of view in a frame, that frame is skipped.

## The website's Live OCR page

The website's **Live OCR** page (`/live-ocr`) shows the latest meter photo, with the meter cropped to the
middle, next to what was read: whole cubic metres (the drums), the 100 L, 10 L and 1 L dials, the
confidence and the time. Nothing is stored: photos go straight to whoever has the page open over
Supabase Realtime, using the URL and publishable key in `../website/.env`. With nothing received for
3 minutes the page says Offline.

- Add `--live` to `read` or `watch` to send each photo and its reading to the page, for example
  `read --follow --new-only --live` for the ESP32 folder, or `watch --camera 0 --live`.
- To read photos people **upload on the page**, keep this running on the AquaWatch computer:

  ```bash
  .venv\Scripts\python read_meter.py serve
  ```

  The page shows whether it is running. Uploads are shrunk in the browser to fit one Realtime message
  (256 KB on Supabase's free plan); the reader sends the result back to every open Live OCR page.

## Photo tips

- Any angle works, but straight on is best; very steep angles (over about 60°) can hide digits
  behind the window frame.
- The meter can be anywhere in the picture: any corner, any edge, or the middle.
- What matters is its size: the meter's round glass must be at least **120 pixels across** in the
  picture (for a 1080p camera, about an eighth of the frame's height). Smaller than that, the small
  dials are only a few pixels wide, so you get "no reading … move the camera closer" instead of a
  guess. Under about 300 pixels it still reads, but warns you to move closer. Bigger is better.
- Avoid a bright reflection right over a dial. Darkness, coloured light and shadows are fine; a
  dial burnt white by glare gives a warning and a low confidence, so `watch` skips it.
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
2. **Dials**: on each dial, the pointer's pivot is found (the middle of its round body). Then every
   direction is scored two ways:
   - **Shape (most of the score):** the pointer's whole teardrop shape, taken from the calibration
     photo, is turned to every angle and matched against the hub. A reflection streak or a lit patch
     isn't teardrop-shaped, so it barely moves the match. Because the match uses the whole outline,
     a tiny change in the picture can't flip it to another direction.
   - **Reach:** how far pointer-white colour reaches unbroken from the body. This helps on faint,
     thin tips.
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

Changes you can't see should never change the reading. This re-saves each confirmed photo at
different JPEG qualities, adds faint noise, and resizes, brightens, shifts and blurs it slightly
(19 versions of each photo), and checks every one still reads the confirmed litres:

```bash
.venv\Scripts\python tests\jitter_test.py
```

Lighting: each confirmed photo made darker (down to 35%), brighter, lower in contrast, yellow or
blue, lit from one side, partly shadowed, with a glare spot, or dim and grainy (20 versions each):

```bash
.venv\Scripts\python tests\lighting_test.py
```

Current result: 38 of 40 read correctly. The other 2 have the ×0.1 dial burnt white (a glare spot
right on it, or the angled photo made 1.5× brighter), so its pointer can't be seen. The reader
says so and gives confidence 0.3, so `watch` skips them. It never gave a confident wrong reading.
Darkness, colour, shadows and uneven light caused no errors; glare on a dial is the one thing to
avoid.

Position and size: each confirmed photo placed in every corner, on every edge and in the middle of
a 1920×1080 camera frame and a 3000×4000 phone photo, shrunk step by step in the top-right corner,
and partly cut off at each side:

```bash
.venv\Scripts\python tests\position_test.py
```

Every placement reads correctly. A meter whose glass is under 120 pixels across, or that is cut
through by the picture's edge, gives "no reading", never a confident wrong number.

Jitter result: 38 of 38. Before the pointer-shape matching, the angled photo (313 L) read
correctly only as the exact original file, and its changed versions read anywhere from 133 to 323 L.

Synthetic photos with known readings:

```bash
.venv\Scripts\python tests\synthetic_test.py --cases 150
.venv\Scripts\python tests\synthetic_test.py --cases 150 --camera
.venv\Scripts\python tests\synthetic_test.py --cases 60 --ccw
```

This makes photos with known readings from the reference photo. It turns the real dials to random
positions and paints random numbers on the drums in a different font (including half-rolled ones
around 999.9 → 1000). `--camera` also tilts, zooms, shifts and re-lights the picture; `--ccw` makes
the dials turn anticlockwise. Current results: 355 of 360 readings right to the litre, and all 360
within 1 L. The five misses were true values within 0.05 L of a half-litre (e.g. 9,943,524.5 read
as 9,943,525), where rounding can go either way. Before rounding, the median error is about 0.03 L.
(The pointers are turned from the confirmed angles in the calibration photo, the geared reading of
269 L, so the test pictures carry no error of their own.)

It also reads 269 L from the reference photo turned to any angle (up to upside down), zoomed from
×0.35 to ×3, tilted side-on, placed small in a 4000-pixel phone photo or a wide shot, or off to
one side, and refuses a picture with no meter in it.

These are synthetic photos made from real ones. More real photos at different readings are the
best check.
