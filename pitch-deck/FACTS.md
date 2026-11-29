# AquaWatch Round 3: facts sheet

Every number in the Round 3 deck, where it comes from, and whether it's safe to say on stage.
Worked out by [facts.py](facts.py) from the `WaterUsage` table in Supabase (read-only), with the
same anomaly model the project uses; raw results in [facts.json](facts.json). Re-run it before the
final deck:

```
..\anomaly-model\.venv\Scripts\python facts.py
```

Status: **OK** = checked, safe to use. **FIX** = the deck's current wording needs changing.
**OPEN** = needs an answer from Wish before it goes on a slide.

## ⚠ Open before anything else: where the week of data came from

The deck calls these "real data from a real meter, read by my ESP32". Three things in the data
don't fit that, and a judge who looks closely could notice them:

1. **It is perfectly regular.** All 23,041 readings sit exactly on :00 or :30 seconds, every gap is
   exactly 30 s, and there isn't a single missing reading in 8 days. A real ESP32 on Wi-Fi almost
   always drops or delays some readings.
2. **It is faster than the meter on stage can run.** The SANWA meter in the photos is rated
   Q3 = 1.6 m³/h (about 27 L/min; its overload limit is about 33 L/min). In the data, 434 readings
   are above 33 L/min, and the spikes reach 316 L/min, about ten times what that meter can pass.
3. **The totals don't match that meter.** The data's meter total runs from 4,879 L to 105,106 L;
   the SANWA meter in the photos shows 269 L and 313 L.

So either the data came from a different, bigger meter, or it was simulated or edited. Both are
fine to present, **if labelled correctly**: "a week of real readings from [which meter, where]" or
"a realistic simulated week, used to test the AI". The Round 2 deck's own rule was "honest
simulated-data labels". Slides 2, 7 and 8 and the "One week of real data" title depend on this.

## The data

| Fact | Value | Status |
| --- | --- | --- |
| Readings | 23,041 | OK (count) / OPEN (source) |
| Period | Sat 7 Nov 00:00 to Sun 15 Nov 00:00 (8 days) | OK |
| Interval | every 30 s, no gaps | OK (see open point 1) |
| Total water | 100,227 L (100.2 m³) | OPEN |
| Average full weekday (9–13 Nov) | 16,630 L | OPEN |
| Average weekend day (Sat 7, Sun 8, Sat 14 Nov) | 5,692 L (7,499 / 2,783 / 6,793) | OPEN |
| Typical weekday daytime flow | 14 L/min | OPEN |
| Night (1–5 am) | water flowing in 71% of readings, typically 2 L/min | OPEN |

**Website vs deck:** the website stops its data at Sat 14 Nov 13:05 (as asked earlier); the model
and these numbers use everything up to Sun 15 Nov 00:00 (1,310 more readings). Two of the 16 events
(Sat 14 Nov 13:10 and 17:45) are after the website's cut-off, so they don't appear on the website.
Pick one range for the deck and the website so a judge who checks sees the same thing.

## What Isolation Forest found

Same settings as the anomaly model (300 trees, contamination 0.3%, last 30 days).

| Fact | Value | Status |
| --- | --- | --- |
| Unusual events | 16 (70 readings) | OK |
| Spikes | 15, each 84–158 L in one 30 s reading | OK (README said 81–158; 84 is right per event) |
| Long run | 1: Fri 13 Nov, 11:02–11:50 | OK |
| Events up to the website cut-off | 14 | OK |

**The 13 Nov run: FIX the slide wording.** The deck says "1,288 L over 48 minutes". 1,288 L is
only the water in the 54 readings the model flagged; the whole 48 minutes used **2,083 L**. Other
weekdays use about **758 L** in the same 48 minutes, so the run used about **1,300 L more than
usual**. Suggested: "Fri 13 Nov: 2,083 L in 48 minutes, about 1,300 L more than a normal day".

**"0 false alarms on normal days": FIX.** We can't call anything a false alarm without knowing what
really happened at each event. What we can say: every alert was either a single big spike or the
13 Nov run; ordinary weekday use never triggered one. Suggested: "No alerts on ordinary days".

## Could one fixed threshold have done the same? No claim for the deck.

Checked on this week:

- **Spikes:** a threshold of 81 L per reading catches all 15, with no other reading above it.
- **The 13 Nov run:** a threshold on the 10-minute average of 54 L/min catches it, with no other
  alert all week. Set lower to cover half the run (43 L/min), it adds 3 extra alerts.

So on this week, **two well-chosen thresholds would have caught the same events**. The claim
"no single threshold can do this" is **not supported** and must stay out of the deck.

What *is* true and worth saying: those thresholds were only easy to pick **after** seeing the
answers. Isolation Forest found the same events **without being told** what a spike or a heavy
run looks like, or where to set any line, and it adjusts by time of day and weekday. A threshold
chosen in advance, before anyone knew about the 13 Nov run, could easily have been too high (missed
it) or too low (more alerts).

## Meter reading (OCR): from the test runs on 24–25 Nov

| Slide 6 figure | Test | Status |
| --- | --- | --- |
| 38 / 38 | `tests/jitter_test.py`: re-saved, noise, resized, shifted, blurred | OK |
| 40 / 40 | `tests/lighting_test.py`: 38 read right, 2 flagged as unreadable (glare burns a dial white) | OK, wording already says "or flagged" |
| 66 / 66 | `tests/position_test.py`: 36 placements, 16 cut-offs, 14 sizes | OK |
| 360 / 360 within 1 L | `tests/synthetic_test.py`: 150 normal + 150 camera moved + 60 anticlockwise | OK |
| 269 L confirmed | `tests/real_photos_test.py` | OK |

All of these are on **two real photos** plus generated variations of them. Say "tested", not
"proven in the field".

## Value (slide 9): waiting on the open point

The Round 2 deck's figures (35 THB/m³, 3,000–5,000 THB per camera, 1,000–2,000 THB/year software,
3–8 month payback) were marked illustrative and still are. Once the data source is settled, slide 9
can use this week's measured events, for example the ~1,300 L extra on 13 Nov and ~1,900 L in the
15 spikes, priced at a stated water tariff, with the assumptions shown on the slide.
