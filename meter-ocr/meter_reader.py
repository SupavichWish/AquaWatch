"""
Reads a mechanical water meter (number drums + pointer dials) from a photo and returns litres.

How a reading is made
1. Align: the photo is matched to the calibration reference photo (ORB features + homography),
   so a camera that has moved or rotated a little still reads correctly.
2. Dials: each pointer's tip angle is measured (pointer = the light or dark shape on the hub),
   then turned into a continuous value 0-10 using that dial's zero mark and turning direction.
3. Drums: each number drum's position is found by sliding a strip of digit templates
   (…, 8, 9, 0, 1, …) along it, so a half-rolled digit gives a position like 3.5, not an error.
   Tesseract, when installed, gives a second opinion on digits sitting squarely in the window.
4. Cascade: every wheel is checked against the one below it, the way a person reads a meter:
   if the ×0.01 dial is at 9.8, the ×0.1 pointer sitting near 3 means 2.98, not 3.98.

All positions in meter_config.json are in reference-photo pixels.
"""
from __future__ import annotations

import glob
import json
import math
import os
import shutil
from dataclasses import dataclass, field, asdict

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(HERE, "templates")
FONT_DIRS = [os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts"), "/usr/share/fonts", "/Library/Fonts"]
# Fonts tried for digits not yet learned from the real meter; the closest match to learned digits wins.
CANDIDATE_FONTS = ["bahnschrift.ttf", "ARIALNB.TTF", "ARIALN.TTF", "arialbd.ttf", "arial.ttf", "calibrib.ttf",
                   "segoeuib.ttf", "DejaVuSansCondensed-Bold.ttf", "DejaVuSans-Bold.ttf"]


# --------------------------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------------------------

def load_config(path: str) -> dict:
    with open(path, encoding="utf8") as f:
        cfg = json.load(f)
    cfg["_dir"] = os.path.dirname(os.path.abspath(path))
    return cfg


def file_md5(path: str) -> str:
    import hashlib
    with open(path, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()


def save_config(cfg: dict, path: str) -> None:
    data = {k: v for k, v in cfg.items() if not k.startswith("_")}
    with open(path, "w", encoding="utf8") as f:
        json.dump(data, f, indent=2)


# --------------------------------------------------------------------------------------------
# Alignment to the reference photo
# --------------------------------------------------------------------------------------------

class MeterNotFound(Exception):
    """The photo doesn't show the meter clearly enough to line it up with the reference photo."""


class Aligner:
    """
    Finds the meter in any photo and warps it onto the reference photo, so the calibrated positions
    of the drums and dials fit. This is what makes calibration automatic: the meter is always the
    same, so one calibration works for photos taken from any angle, distance or camera.

    1. Search: ORB features on the meter's fixed parts (ring, printing, dial numbers; not the
       pointers or drums), tried at several zoom levels so a close-up or a wide shot both work.
    2. Polish: ECC image alignment on the same fixed parts, accurate to a fraction of a pixel.
    3. Check: the lined-up photo must actually look like the meter, or no reading is given.
    """

    MIN_INLIERS = 30
    MIN_SIMILARITY = 0.35
    MIN_FACE_PX = 120  # the meter's glass must be at least this many photo pixels across

    def __init__(self, reference_bgr: np.ndarray, moving_regions: list[tuple[int, int, int, int]],
                 face: tuple[float, float, float]):
        self.ref_shape = reference_bgr.shape[:2]
        h, w = self.ref_shape
        gray = _prep_gray(reference_bgr)
        # Fixed parts of the meter: inside the meter's face circle, minus everything that moves.
        mask = np.zeros(gray.shape, np.uint8)
        cv2.circle(mask, (int(face[0]), int(face[1])), int(face[2]), 255, -1)
        for x0, y0, x1, y1 in moving_regions:
            cv2.rectangle(mask, (x0, y0), (x1, y1), 0, -1)
        self.mask = mask
        # AKAZE copes best with steep angles and glare on the glass; ORB is a fast backup.
        self.detectors = []
        for det in (cv2.AKAZE_create(threshold=0.0005), cv2.ORB_create(nfeatures=4000, scaleFactor=1.2, nlevels=8)):
            kp, des = det.detectAndCompute(gray, mask)
            if des is not None and len(kp) >= 20:
                self.detectors.append((det, kp, des))
        self.ref_small = cv2.resize(gray, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
        self.mask_small = cv2.resize(mask, (w // 2, h // 2), interpolation=cv2.INTER_NEAREST)
        self.face_area = math.pi * face[2] ** 2
        self.face = face
        self.last_to_photo = None  # reference -> photo mapping of the last photo lined up

    def _match(self, gray: np.ndarray, scale: float, detector):
        """Homography from the photo (at this zoom) to the reference, and its inlier count."""
        det, ref_kp, ref_des = detector
        g = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
        kp, des = det.detectAndCompute(g, None)
        if des is None or len(kp) < 20:
            return None, 0
        pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(des, ref_des, k=2)
        good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < 0.75 * n.distance]
        if len(good) < self.MIN_INLIERS:
            return None, 0
        src = np.float32([kp[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
        dst = np.float32([ref_kp[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
        H, inl = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
        if H is None or inl is None:
            return None, 0
        H = H @ np.diag([scale, scale, 1.0])  # from original photo pixels
        return H, int(inl.sum())

    def _zooms(self, shape) -> list[float]:
        # Start where the photo's size matches the reference, then try closer and wider framings.
        h, w = self.ref_shape
        base = math.sqrt((h * w) / (shape[0] * shape[1]))
        zooms = []
        for k in (1.0, 2.0, 0.5, 3.0, 0.33, 4.0, 0.25, 6.0):
            s = base * k
            if 0.05 <= s <= 8 and (shape[0] * s) * (shape[1] * s) <= 30e6 and min(shape[:2]) * s >= 150:
                zooms.append(s)
        return zooms

    def align(self, img_bgr: np.ndarray) -> tuple[np.ndarray, dict]:
        self.last_to_photo = None
        h, w = self.ref_shape
        gray = _prep_gray(img_bgr)
        best_H, best_n = None, 0
        for detector in self.detectors:
            for s in self._zooms(gray.shape):
                H, n = self._match(gray, s, detector)
                if H is not None and n > best_n and _sane_homography(H, gray.shape, self.ref_shape):
                    best_H, best_n = H, n
                if best_n >= 150:  # plenty: no need to try other zoom levels
                    break
            if best_n >= 150:
                break
        info = {"aligned": False, "inliers": best_n, "refined": False}
        if best_H is None or best_n < self.MIN_INLIERS:
            raise MeterNotFound("couldn't find the meter in this photo (too few matching details)")

        # Polish with ECC on the fixed parts: maps reference pixels to photo pixels precisely.
        to_photo = np.linalg.inv(best_H)
        warped = cv2.warpPerspective(gray, to_photo, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        small = cv2.resize(warped, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
        try:
            W = np.eye(3, dtype=np.float32)
            crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-5)
            cc, W = cv2.findTransformECC(self.ref_small, small, W, cv2.MOTION_HOMOGRAPHY, crit, self.mask_small, 5)
            S = np.diag([2.0, 2.0, 1.0]).astype(np.float64)
            W_full = S @ W.astype(np.float64) @ np.linalg.inv(S)
            if cc > 0.5 and _sane_homography(np.linalg.inv(W_full), (h, w), (h, w)):
                to_photo = to_photo @ W_full
                info["refined"] = True
        except cv2.error:
            pass  # keep the feature-based line-up

        aligned = cv2.warpPerspective(img_bgr, to_photo, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        # Check: on the fixed parts, the lined-up photo must look like the reference.
        a = cv2.resize(_prep_gray(aligned), (w // 2, h // 2), interpolation=cv2.INTER_AREA).astype(np.float32)
        m = self.mask_small > 0
        sim = _ncc(a[m], self.ref_small.astype(np.float32)[m])
        info["similarity"] = round(sim, 3)
        if sim < self.MIN_SIMILARITY:
            raise MeterNotFound(f"the photo doesn't line up with the meter (match {sim:.2f})")
        # How many photo pixels cover the meter's face, relative to the reference photo.
        corners = cv2.perspectiveTransform(np.float32([[[0, 0]], [[w, 0]], [[w, h]], [[0, h]]]), to_photo)
        detail = abs(cv2.contourArea(corners)) / (w * h)
        info["detail"] = round(detail, 2)
        # Below this the small dials are only a few pixels across and the reading turns into a guess
        # (tested: right at 114 px across the meter's glass, wrong at 102 px). Refuse instead.
        face_px = 2 * self.face[2] * math.sqrt(detail) if self.face else None
        if face_px is not None:
            info["face_px"] = round(face_px)
            if face_px < self.MIN_FACE_PX:
                raise MeterNotFound(f"the meter is too small in this photo (its glass is {face_px:.0f} pixels "
                                    f"across; it needs at least {self.MIN_FACE_PX}): move the camera closer or zoom in")
        if info["detail"] < 0.35:
            info["warning"] = "the meter is small in this photo; move closer for a more reliable reading"
        info["aligned"] = True
        self.last_to_photo = to_photo
        return aligned, info


def face_circle(cfg: dict) -> tuple[float, float, float]:
    """The meter's face (x, y, radius) in the reference photo: from the config, or a circle
    around the drums and dials with a margin for the printing and the ring around them."""
    if cfg.get("face"):
        return tuple(cfg["face"])
    pts = []
    for d in cfg["dials"]:
        pts.append((d["center"][0], d["center"][1], d["hub_radius"] * 1.5))
    for c in cfg["drums"]["columns"]:
        pts += [(c["x0"], c["y0"], 0), (c["x1"], c["y1"], 0)]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    r = max(math.hypot(x - cx, y - cy) + e for x, y, e in pts)
    return cx, cy, r * 1.3


def _prep_gray(img_bgr: np.ndarray) -> np.ndarray:
    g = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    return cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(g)


def _sane_homography(H: np.ndarray, src_shape, dst_shape) -> bool:
    """Rejects line-ups that fold, mirror or wildly stretch the picture."""
    h, w = src_shape[:2]
    pts = cv2.perspectiveTransform(np.float32([[[0, 0]], [[w, 0]], [[w, h]], [[0, h]]]), H)
    if not np.all(np.isfinite(pts)):
        return False
    quad = pts.reshape(4, 2)
    if not cv2.isContourConvex(quad.astype(np.float32)):
        return False
    # Mirror images aren't the meter: the corner order must keep its turning direction.
    signed = 0.5 * sum(quad[i, 0] * quad[(i + 1) % 4, 1] - quad[(i + 1) % 4, 0] * quad[i, 1] for i in range(4))
    if signed <= 0:
        return False
    # Opposite sides shouldn't differ by more than 4x (a very steep, unreadable angle).
    sides = [np.linalg.norm(quad[i] - quad[(i + 1) % 4]) for i in range(4)]
    return max(sides[0], sides[2]) < 4 * min(sides[0], sides[2]) and max(sides[1], sides[3]) < 4 * min(sides[1], sides[3])


# --------------------------------------------------------------------------------------------
# Dials
# --------------------------------------------------------------------------------------------

@dataclass
class DialResult:
    name: str
    raw: float          # continuous 0-10 from the pointer angle alone
    angle: float        # pointer tip angle, degrees clockwise from straight up (reference frame)
    center: tuple
    tip: tuple
    quality: float      # 0-1: how clearly a pointer tip stood out
    digit: int = 0      # after the cascade
    value: float = 0.0  # after the cascade, continuous 0-10


def angle_cw_from_up(dx: float, dy: float) -> float:
    return math.degrees(math.atan2(dx, -dy)) % 360.0


def _refine_hub(gray: np.ndarray, cx: float, cy: float, r: float) -> tuple[float, float, float]:
    """Finds the round hub near the calibrated position (tolerates a few pixels of drift)."""
    pad = int(r * 1.6)
    x0, y0 = int(max(cx - pad, 0)), int(max(cy - pad, 0))
    roi = gray[y0:int(cy + pad), x0:int(cx + pad)]
    if roi.size == 0:
        return cx, cy, r
    blur = cv2.GaussianBlur(roi, (5, 5), 1.5)
    circles = cv2.HoughCircles(blur, cv2.HOUGH_GRADIENT, dp=1, minDist=r, param1=80, param2=18,
                               minRadius=int(r * 0.85), maxRadius=int(r * 1.15))
    if circles is None:
        return cx, cy, r
    best = None
    for x, y, rr in circles[0]:
        d = math.hypot(x + x0 - cx, y + y0 - cy)
        if d < r * 0.3 and (best is None or d < best[0]):
            best = (d, x + x0, y + y0, rr)
    return (best[1], best[2], float(best[3])) if best else (cx, cy, r)


class PointerTemplate:
    """
    The pointer's whole teardrop shape (round body + tapering tip), taken from the calibration
    photo, where the pointers are clear and the reading is confirmed. Turning it to every angle and
    matching it against a hub finds the pointer by its shape, not just by how far something light
    reaches from the body. A reflection streak or a lit patch beside the tip isn't teardrop-shaped,
    so it barely moves the match, and the match uses the whole outline, so a tiny change in the
    picture (a re-save, noise, a different camera frame) can't flip it to another direction.
    """

    PAD = 20

    def __init__(self, ref_res: DialResult, angle: float, hub_radius: float):
        m, x0, y0 = ref_res._mask, ref_res._x0, ref_res._y0
        px, py = ref_res.center
        self.half = int(hub_radius)
        size = 2 * self.half + 1 + 2 * self.PAD
        shape = np.zeros((size, size), np.float32)
        ys, xs = np.nonzero(m)
        yy = np.round(ys + y0 - py).astype(int) + self.half + self.PAD
        xx = np.round(xs + x0 - px).astype(int) + self.half + self.PAD
        ok = (yy >= 0) & (yy < size) & (xx >= 0) & (xx < size)
        shape[yy[ok], xx[ok]] = 1.0
        self.shape = cv2.GaussianBlur(shape, (5, 5), 1.0)  # soft edges: tolerant of a pixel or two
        self.angle = angle  # where this pointer points in the calibration photo (degrees from up)
        c = float(self.half + self.PAD)
        S = 2 * self.half + 1
        # The shape turned to every whole degree, worked out once.
        self.turned = [cv2.warpAffine(self.shape, cv2.getRotationMatrix2D((c, c), -(a - angle), 1.0),
                                      (size, size))[self.PAD:self.PAD + S, self.PAD:self.PAD + S]
                       for a in range(360)]

    def profile(self, gray: np.ndarray, pivot: tuple, light_pointer: bool, shift: int = 4) -> np.ndarray | None:
        """Match score (-1..1) for the pointer pointing at each whole degree, 0-359."""
        cx, cy = int(round(pivot[0])), int(round(pivot[1]))
        r = self.half + shift  # the pivot may be a few pixels out: search around it
        if cy - r < 0 or cx - r < 0 or cy + r + 1 > gray.shape[0] or cx + r + 1 > gray.shape[1]:
            return None
        obs = gray[cy - r:cy + r + 1, cx - r:cx + r + 1].astype(np.float32)
        if not light_pointer:
            obs = 255 - obs
        return np.array([cv2.matchTemplate(obs, t, cv2.TM_CCOEFF_NORMED).max() for t in self.turned])


SHAPE_WEIGHT = 0.75  # share of the tip evidence from the pointer's shape (the rest: how far light reaches)
WASHED_OUT = 0.5     # a hub more than half burnt to pure white (glare, too bright) hides its pointer


def burnt_white(gray: np.ndarray, dial: dict) -> float:
    """Share of the dial's hub that is pure white: the pointer can't be seen there, by anyone."""
    cx, cy = dial["center"]
    r = float(dial["hub_radius"]) * 0.93
    x0, y0 = max(int(cx - r), 0), max(int(cy - r), 0)
    roi = gray[y0:int(cy + r) + 1, x0:int(cx + r) + 1]
    yy, xx = np.mgrid[0:roi.shape[0], 0:roi.shape[1]]
    disc = np.hypot(xx + x0 - cx, yy + y0 - cy) < r
    return float((roi[disc] >= 245).mean()) if disc.any() else 0.0


def read_dial(gray: np.ndarray, dial: dict, template: PointerTemplate | None = None) -> DialResult:
    cx, cy = dial["center"]
    r = float(dial["hub_radius"])
    cx, cy, r = _refine_hub(gray, cx, cy, r)

    pad = int(r + 4)
    x0, y0 = int(cx) - pad, int(cy) - pad
    roi = gray[max(y0, 0):int(cy) + pad + 1, max(x0, 0):int(cx) + pad + 1].astype(np.float32)
    x0, y0 = max(x0, 0), max(y0, 0)
    yy, xx = np.mgrid[0:roi.shape[0], 0:roi.shape[1]]
    dx, dy = xx + x0 - cx, yy + y0 - cy
    rr = np.hypot(dx, dy)
    disc = rr < r * 0.93

    # Pointer = whichever side of the hub's brightness split covers the pivot, since the
    # pointer's round body always sits on it (works for light-on-dark and dark-on-light).
    smooth = cv2.GaussianBlur(roi, (3, 3), 0)
    vals = smooth[disc].astype(np.uint8)
    t, _ = cv2.threshold(vals.reshape(-1, 1), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    bright = (smooth > t) & disc
    pivot = rr < r * 0.15
    light_pointer = bright[pivot].mean() >= 0.5
    pointer = bright if light_pointer else (~bright & disc)
    m = cv2.morphologyEx(pointer.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    # Keep the piece touching the middle of the hub (drops glare spots near the rim).
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m)
    if n > 1:
        c_lab = lab[int(cy) - y0, int(cx) - x0]
        if c_lab == 0:
            c_lab = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        m = (lab == c_lab).astype(np.uint8)
    ys, xs = np.nonzero(m)
    if len(xs) < 10:
        return DialResult(dial["name"], 0.0, 0.0, (cx, cy), (cx, cy), 0.0)

    # Pivot = the thickest point of the pointer (the middle of its round body). The pointer sits
    # above the dial face, so in an angled photo it can be shifted from the hub's centre.
    dist = cv2.distanceTransform(np.pad(m, 1), cv2.DIST_L2, 5)[1:-1, 1:-1]
    body_r = float(dist.max())
    thick = dist >= body_r * 0.9
    tys, txs = np.nonzero(thick)
    hub_cx, hub_cy = cx, cy
    cx, cy = txs.mean() + x0, tys.mean() + y0

    # Tip evidence for every direction (1° steps), from two independent measures that fail in
    # different ways, so each covers the other's blind spot:
    #  A. how much brighter than the hub's usual shade at that distance the ray is (good for
    #     faint grey tips; fooled by a lit patch of hub);
    #  B. how far pointer-white colour reaches past the round body (good against lit patches,
    #     which are hub-grey right next to the body; weaker on faint tips).
    angles = np.deg2rad(np.arange(0, 360, 1.0))
    sin, cos = np.sin(angles), np.cos(angles)
    # Distance from the pivot to the hub's black rim in each direction; stop short of it.
    ox, oy = cx - hub_cx, cy - hub_cy
    proj = ox * sin - oy * cos
    rim = -proj + np.sqrt(np.maximum(proj ** 2 - (ox ** 2 + oy ** 2 - r ** 2), 0))
    limit = rim - max(3.0, r * 0.1)
    radii = np.linspace(body_r * 0.6, float(limit.max()), 48)
    step = radii[1] - radii[0]
    map_x = (cx - x0 + np.outer(sin, radii)).astype(np.float32)
    map_y = (cy - y0 - np.outer(cos, radii)).astype(np.float32)
    polar = cv2.remap(smooth, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    if not light_pointer:
        polar = 255 - polar
    inside = radii[None, :] <= limit[:, None]
    # How pointer-like each sample is: 1 = pointer colour, 0 = the darkest hub in that direction.
    # Past the round body a tip stays close to pointer colour for a long way; hub shading drops
    # to hub colour straight away, even where the hub is lighter or darkens gradually.
    pointer_level = float(np.median(polar[:, radii <= body_r * 0.8]))
    # Walking out from the body, a tip only ever gets darker. Reflections and lit patches on the
    # hub come after a darker gap (dip, then rise), so only count brightness that continues
    # unbroken from the body: the running minimum along each ray.
    envelope = np.minimum.accumulate(np.where(inside, polar, 0.0), axis=1)
    hub_level = np.where(inside, polar, np.inf).min(axis=1)
    likeness = np.clip((envelope - hub_level[:, None]) / np.maximum(pointer_level - hub_level[:, None], 25), 0, 1)
    # Only clearly pointer-coloured samples count: a slightly lighter stretch of hub would
    # otherwise add up over a long distance and rival a short real tip.
    likeness = np.clip((likeness - 0.35) / 0.65, 0, 1)
    past_body = (radii[None, :] > body_r * 1.1) & inside
    extent = (likeness * past_body).sum(axis=1) * step  # B: how far pointer colour reaches

    # A: brightness above the hub's usual shade at each distance, nearer the body counting more.
    contrast = np.clip(envelope - np.median(envelope, axis=0, keepdims=True), 0, None) * past_body
    weight = np.clip(1.0 - 0.6 * (radii - body_r) / max(radii[-1] - body_r, 1e-6), 0.2, 1.0)
    bright = (contrast * weight[None, :]).sum(axis=1)

    wrap = lambda p, k: np.concatenate([p[-k:], p, p[:k]], axis=0)
    smooth7 = lambda p: np.convolve(wrap(p, 3), np.ones(7) / 7, "valid")

    def norm(p):
        p = smooth7(p) - np.median(p)
        return np.clip(p / max(p.max(), 1e-6), 0, 1)

    profile = 0.8 * norm(extent) + 0.2 * norm(bright)
    shape = template.profile(gray, (cx, cy), light_pointer) if template is not None else None
    if shape is not None:
        # Shape match relative to its own typical level: 1 at the best angle, 0 at the median.
        top, mid = float(shape.max()), float(np.median(shape))
        shape = np.clip((shape - mid) / max(top - mid, 1e-6), 0, 1)
        profile = SHAPE_WEIGHT * shape + (1 - SHAPE_WEIGHT) * profile
    peak = int(np.argmax(profile))
    if profile[peak] <= 0:
        return DialResult(dial["name"], 0.0, 0.0, (cx, cy), (cx, cy), 0.0)
    # Refine: weighted circular mean within ±15° of the peak.
    win = np.arange(peak - 15, peak + 16)
    wts = np.clip(profile[win % 360] - 0.6 * profile[peak], 0, None)
    vx = (wts * np.sin(np.deg2rad(win))).sum()
    vy = -(wts * np.cos(np.deg2rad(win))).sum()
    ang = angle_cw_from_up(vx, vy)
    tip_r = float(body_r + extent[peak] + 2)
    # Quality: how much the best direction beats the best one well away from it.
    second = max(profile[(peak + d) % 360] for d in range(40, 321))
    quality = float(np.clip((profile[peak] - second) / 0.5, 0, 1))

    zero = float(dial.get("zero_angle", 0.0))
    sign = 1.0 if dial.get("direction", "clockwise") == "clockwise" else -1.0
    raw = ((ang - zero) * sign % 360.0) / 36.0
    tip = (cx + tip_r * math.sin(math.radians(ang)), cy - tip_r * math.cos(math.radians(ang)))
    res = DialResult(dial["name"], raw, ang, (cx, cy), tip, quality)
    res._profile, res._zero, res._sign, res._tip_r = profile, zero, sign, tip_r
    res._extent, res._bright = norm(extent), norm(bright)
    res._mask, res._x0, res._y0 = m, x0, y0
    return res


VALUE_STEP = 0.01  # dial values are scored on a 0.01-digit grid


def _value_scores(res: DialResult) -> np.ndarray:
    """Tip evidence for every dial value 0.00-9.99, with ±4° of slack for parallax."""
    prof = getattr(res, "_profile", None)
    n = int(round(10 / VALUE_STEP))
    if prof is None:
        return np.zeros(n)
    slack = np.max(np.stack([np.roll(prof, s) for s in range(-4, 5)]), axis=0)
    # The slack makes the top of each peak flat; a little of the exact score breaks the tie
    # toward the true peak instead of its low edge.
    score = slack + 0.05 * prof
    vals = np.arange(n) * VALUE_STEP
    ang = np.round((res._zero + res._sign * vals * 36.0) % 360.0).astype(int) % 360
    return score[ang]


def decode_dials(dials: list[DialResult]) -> list[str]:
    """
    Reads all the dials together. They're geared: each dial sits at digit + (the dial below)/10.
    So every candidate position of the smallest dial fixes where every bigger pointer must be,
    give or take its whole digit. All combinations are scored at once and the one where all the
    pointers agree best wins. A clear pointer then corrects a faint or confusing one: e.g. the
    x0.01 pointer's exact angle pins the x0.001 dial to within about half a digit.
    """
    warnings = []
    n = int(round(10 / VALUE_STEP))
    scores = [_value_scores(d) for d in dials]
    # values[k] = candidate continuous values of dial k for every (smallest value, digits above).
    v_small = np.arange(n) * VALUE_STEP
    total = scores[-1].copy()[:, None]           # shape: (smallest value, combo)
    values = [v_small[:, None]]
    for k in range(len(dials) - 2, -1, -1):
        lower = values[0]                         # continuous value of the dial just below
        cand = np.arange(10)[None, None, :] + lower[..., None] / 10.0   # (v, combo, digit)
        idx = np.clip(np.round(cand / VALUE_STEP).astype(int), 0, n - 1)
        s = scores[k][idx]
        total = (total[..., None] + s).reshape(total.shape[0], -1)
        values = [cand.reshape(cand.shape[0], -1)] + [np.repeat(v, 10, axis=1) for v in values]
    best = np.unravel_index(int(np.argmax(total)), total.shape)
    chosen = [float(v[best]) for v in values]
    best_total = float(total[best])
    # How clearly the winner beats a reading that differs by a whole litre or more.
    margin = []
    for i in range(len(dials)):
        alt = total.copy()
        diff = np.abs((values[i] - chosen[i] + 5) % 10 - 5)
        alt[diff < 0.5] = -np.inf
        margin.append(best_total - float(alt.max()))

    # The smallest dial's own reading is finer than the 0.01 grid (it averages around the tip), so
    # when it agrees with the winner, use it and carry the small difference up to the other dials.
    nd = len(dials)
    shift = (dials[-1].raw - chosen[-1] + 5) % 10 - 5
    if abs(shift) < 0.5:
        units = sum(chosen[i] if i == nd - 1 else round(chosen[i] - chosen[i + 1] / 10) % 10 * 10 ** (nd - 1 - i)
                    for i in range(nd)) + shift  # whole reading in smallest-dial digits
        units %= 10 ** nd
        chosen = [(units / 10 ** (nd - 1 - i)) % 10 for i in range(nd)]

    for i, d in enumerate(dials):
        d.raw_independent = d.raw
        d.raw = chosen[i]
        own = float(scores[i][int(round(d.raw / VALUE_STEP)) % n])
        if abs((d.raw_independent - d.raw + 5) % 10 - 5) > 0.5 and d.quality > 0.5:
            warnings.append(f"dial {d.name}: pointer alone looks like {d.raw_independent:.1f}; "
                            f"{d.raw:.2f} fits the other dials, using that")
        d.quality = float(np.clip(own, 0, 1) * 0.5 + np.clip(margin[i] / 0.6, 0, 1) * 0.5)
        ang = (d._zero + d._sign * d.raw * 36.0) % 360.0 if hasattr(d, "_zero") else d.angle
        d.angle = ang
        if hasattr(d, "_tip_r"):
            d.tip = (d.center[0] + d._tip_r * math.sin(math.radians(ang)),
                     d.center[1] - d._tip_r * math.cos(math.radians(ang)))
    return warnings


# --------------------------------------------------------------------------------------------
# Digit templates
# --------------------------------------------------------------------------------------------

def _find_font(name: str) -> str | None:
    for d in FONT_DIRS:
        for p in glob.glob(os.path.join(d, "**", name), recursive=True):
            return p
    return None


def _tight(binary: np.ndarray) -> np.ndarray:
    ys, xs = np.nonzero(binary > 0.5)
    if len(xs) == 0:
        return binary
    return binary[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def render_digit(font_path: str, digit: int, height: int, stroke: int = 0) -> np.ndarray:
    from PIL import Image, ImageDraw, ImageFont
    size = 200
    font = ImageFont.truetype(font_path, size)
    img = Image.new("L", (size * 2, size * 2), 0)
    ImageDraw.Draw(img).text((size // 2, size // 4), str(digit), fill=255, font=font)
    a = np.array(img, np.float32) / 255.0
    if stroke:
        k = np.ones((abs(stroke) * 3 + 1,) * 2, np.uint8)
        a = cv2.dilate(a, k) if stroke > 0 else cv2.erode(a, k)
    a = _tight(a)
    scale = height / a.shape[0]
    return cv2.resize(a, (max(1, round(a.shape[1] * scale)), height), interpolation=cv2.INTER_AREA)


class DigitTemplates:
    """Digit shapes, normalised to the meter's glyph height. Learned shapes beat rendered ones."""

    def __init__(self, glyph_height: int, font: str | None = None, stroke: int = 0, width_scale: float = 1.0):
        self.h = glyph_height
        self.learned: dict[int, list[np.ndarray]] = {d: [] for d in range(10)}
        self._load_learned()
        self.font_path = _find_font(font) if font else None
        if self.font_path is None:
            self.font_path = next((p for p in map(_find_font, CANDIDATE_FONTS) if p), None)
        self.stroke, self.width_scale = stroke, width_scale
        self.rendered = self._render_all()

    def _render_all(self):
        out = {}
        for d in range(10):
            if self.font_path:
                g = render_digit(self.font_path, d, self.h, self.stroke)
                w = max(1, round(g.shape[1] * self.width_scale))
                out[d] = cv2.resize(g, (w, self.h), interpolation=cv2.INTER_AREA)
            else:  # last resort: OpenCV's built-in vector font
                c = np.zeros((self.h * 2, self.h * 2), np.float32)
                cv2.putText(c, str(d), (2, int(self.h * 1.5)), cv2.FONT_HERSHEY_DUPLEX, self.h / 22, 1.0, 3)
                g = _tight(c)
                out[d] = cv2.resize(g, (max(1, round(g.shape[1] * self.h / g.shape[0])), self.h))
        return out

    def _load_learned(self):
        for p in glob.glob(os.path.join(TEMPLATE_DIR, "digit_*.png")):
            d = int(os.path.basename(p).split("_")[1])
            g = cv2.imread(p, cv2.IMREAD_GRAYSCALE)
            if g is not None:
                self.learned[d].append(cv2.resize(g, (max(1, round(g.shape[1] * self.h / g.shape[0])), self.h)) / 255.0)

    def get(self, d: int) -> np.ndarray:
        if self.learned[d]:
            # Average learned samples (same height; pad widths to the widest).
            w = max(t.shape[1] for t in self.learned[d])
            acc = np.zeros((self.h, w), np.float32)
            for t in self.learned[d]:
                o = (w - t.shape[1]) // 2
                acc[:, o:o + t.shape[1]] += t
            return acc / len(self.learned[d])
        return self.rendered[d]

    @staticmethod
    def save_learned(d: int, glyph: np.ndarray) -> str:
        os.makedirs(TEMPLATE_DIR, exist_ok=True)
        n = len(glob.glob(os.path.join(TEMPLATE_DIR, f"digit_{d}_*.png")))
        if n >= 6:  # keep a handful of samples per digit
            return ""
        path = os.path.join(TEMPLATE_DIR, f"digit_{d}_{n}.png")
        cv2.imwrite(path, (np.clip(glyph, 0, 1) * 255).astype(np.uint8))
        return path


def choose_font(glyph_height: int, real_glyphs: dict[int, list[np.ndarray]]) -> tuple[str | None, int, float]:
    """Picks the installed font, stroke and width that best match digits seen on the real meter."""
    best = (None, 0, 1.0, -2.0)
    samples = [(d, g) for d, gs in real_glyphs.items() for g in gs]
    if not samples:
        return None, 0, 1.0
    for name in CANDIDATE_FONTS:
        path = _find_font(name)
        if not path:
            continue
        for stroke in (-2, -1, 0, 1, 2, 3):
            for d, g in samples:
                t = render_digit(path, d, glyph_height, stroke)
                ws = g.shape[1] / t.shape[1]
                t2 = cv2.resize(t, (g.shape[1], glyph_height), interpolation=cv2.INTER_AREA)
                s = _ncc(t2, g)
                if s > best[3]:
                    best = (name, stroke, ws, s)
    return best[0], best[1], best[2]


def _ncc(a: np.ndarray, b: np.ndarray) -> float:
    a = a.astype(np.float32).ravel() - a.mean()
    b = b.astype(np.float32).ravel() - b.mean()
    d = math.sqrt(float((a * a).sum() * (b * b).sum()))
    return float((a * b).sum() / d) if d > 1e-6 else 0.0


# --------------------------------------------------------------------------------------------
# Drums
# --------------------------------------------------------------------------------------------

@dataclass
class DrumResult:
    raw: float          # continuous drum position 0-10 (3.5 = halfway from 3 to 4)
    score: float        # strip match quality, -1..1
    digit_score: float  # how much better the best digit fits than the runner-up
    tesseract: int | None = None
    tesseract_conf: float = 0.0
    digit: int = 0
    value: float = 0.0


def _binarize_column(col: np.ndarray) -> np.ndarray:
    """White-on-dark glyphs → 0..1 float, robust to lighting."""
    g = cv2.GaussianBlur(col.astype(np.float32), (3, 3), 0)
    lo, hi = np.percentile(g, 25), np.percentile(g, 99)
    if hi - lo < 25:  # nothing bright in the column
        return np.zeros_like(g)
    return np.clip((g - lo) / (hi - lo) * 1.6 - 0.45, 0, 1)


def _strip_image(templates: DigitTemplates, p: float, shape, line_y: float, cx: float, pitch: float):
    h, w = shape
    canvas = np.zeros((h, w), np.float32)
    base = math.floor(p)
    for k in range(base - 2, base + 3):
        g = templates.get(k % 10)
        gy = line_y + (k - p) * pitch - g.shape[0] / 2
        gx = cx - g.shape[1] / 2
        _paste(canvas, g, gx, gy)
    return canvas


def _paste(canvas, g, x, y):
    # Sub-pixel placement via an affine shift, then max-blend.
    h, w = canvas.shape
    M = np.float32([[1, 0, x], [0, 1, y]])
    warped = cv2.warpAffine(g.astype(np.float32), M, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
    np.maximum(canvas, warped, out=canvas)


def read_drum(gray: np.ndarray, col_cfg: dict, drums_cfg: dict, templates: DigitTemplates) -> tuple[DrumResult, np.ndarray]:
    x0, y0, x1, y1 = col_cfg["x0"], col_cfg["y0"], col_cfg["x1"], col_cfg["y1"]
    col = gray[y0:y1, x0:x1]
    obs = _binarize_column(col)
    line_y = col_cfg.get("line_y", drums_cfg["line_y"]) - y0
    cx = col_cfg.get("glyph_cx", (x0 + x1) / 2) - x0
    pitch = float(drums_cfg["pitch"])
    if obs.max() == 0:
        return DrumResult(0.0, -1.0, 0.0), obs

    # Small sideways/vertical drift is absorbed by searching a few pixel shifts too.
    def score_at(p, sx):
        return _ncc(_strip_image(templates, p, obs.shape, line_y, cx + sx, pitch), obs)

    coarse = [(score_at(p, sx), p, sx) for p in np.arange(0, 10, 0.1) for sx in (-2, 0, 2)]
    coarse.sort(reverse=True)
    best = coarse[0]
    for _, p0, sx0 in coarse[:3]:
        for p in np.arange(p0 - 0.1, p0 + 0.1001, 0.02):
            for sx in (sx0 - 1, sx0, sx0 + 1):
                s = score_at(p % 10, sx)
                if s > best[0]:
                    best = (s, p % 10, sx)
    s, p, _ = best
    # Runner-up with a different nearest digit: tells us how sure the digit identity is.
    other = max((c[0] for c in coarse if round(c[1]) % 10 != round(p) % 10), default=-1.0)
    res = DrumResult(float(p), float(s), float(s - other))
    # Lets the cascade ask "how well does the drum match position p?" once it knows from the
    # wheel below exactly how far this drum should be rolled. A little slack, up/down and sideways:
    # the drums sit behind the glass, deeper than the face the photo is lined up on, so in an
    # angled or small photo their digits can be a pixel or two from where they're expected. Without
    # it the right digit can score below a wrong one (tested: a 0 read as 3 on a small, angled meter).
    # The sideways drift is the same for every digit on this drum, so start from the one the free
    # search found rather than trying them all again.
    sxb = best[2]
    res._score_at = lambda q: max(score_at((q + dq) % 10, sx)
                                  for dq in (-0.05, 0.0, 0.05) for sx in (sxb - 1, sxb, sxb + 1))
    return res, obs


def extract_center_glyph(obs: np.ndarray, line_y: float, glyph_h: int) -> np.ndarray | None:
    """The glyph sitting on the reading line, tight-cropped, or None if it's clipped/rolling."""
    b = (obs > 0.5).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(b)
    best = None
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a < 20 or h < glyph_h * 0.85 or h > glyph_h * 1.25:
            continue
        if y <= 0 or y + h >= obs.shape[0]:
            continue
        d = abs(cen[i][1] - line_y)
        if d < glyph_h * 0.15 and (best is None or d < best[0]):
            best = (d, i)
    if best is None:
        return None
    x, y, w, h, _ = st[best[1]]
    g = obs[y:y + h, x:x + w] * (lab[y:y + h, x:x + w] == best[1])
    return cv2.resize(g, (max(1, round(w * glyph_h / h)), glyph_h), interpolation=cv2.INTER_AREA)


# --------------------------------------------------------------------------------------------
# Tesseract (optional second opinion)
# --------------------------------------------------------------------------------------------

def tesseract_path() -> str | None:
    p = shutil.which("tesseract")
    if p:
        return p
    for c in (r"C:\Program Files\Tesseract-OCR\tesseract.exe", r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
              os.path.expandvars(r"%LOCALAPPDATA%\Programs\Tesseract-OCR\tesseract.exe")):
        if os.path.exists(c):
            return c
    return None


def tesseract_digit(glyph: np.ndarray) -> tuple[int | None, float]:
    """Reads one centred glyph with Tesseract. Returns (digit, confidence 0-100)."""
    exe = tesseract_path()
    if exe is None or glyph is None:
        return None, 0.0
    try:
        import pytesseract
    except ImportError:
        return None, 0.0
    pytesseract.pytesseract.tesseract_cmd = exe
    # Tesseract wants dark text on white, with a margin, at a decent size.
    g = (255 - np.clip(glyph, 0, 1) * 255).astype(np.uint8)
    g = cv2.resize(g, None, fx=64 / g.shape[0], fy=64 / g.shape[0], interpolation=cv2.INTER_CUBIC)
    g = cv2.copyMakeBorder(g, 24, 24, 24, 24, cv2.BORDER_CONSTANT, value=255)
    data = pytesseract.image_to_data(g, config="--psm 10 --oem 1 -c tessedit_char_whitelist=0123456789",
                                     output_type=pytesseract.Output.DICT)
    for text, conf in zip(data["text"], data["conf"]):
        text = text.strip()
        if len(text) == 1 and text.isdigit():
            return int(text), float(conf)
    return None, 0.0


# --------------------------------------------------------------------------------------------
# Cascade: combine wheels from least to most significant
# --------------------------------------------------------------------------------------------

def roll_offset(lower_pos: float, mode: str) -> float:
    """
    How far past its digit a drum is rolled, given where the wheel just below it is (0-10, as it
    actually sits). 'continuous' drums are geared to the wheel below: digit + lower_pos/10.
    'step' drums (carry/Geneva drive) only turn while the wheel just below is rolling from 9 to 0.
    """
    if mode == "continuous":
        return lower_pos / 10.0
    return float(np.clip(lower_pos - 9.0, 0.0, 1.0))


def round_liters(x: float) -> int:
    """Nearest whole litre, halves up (269.5 -> 270), unlike Python's round(), which rounds halves to even."""
    return int(math.floor(x + 0.5))


@dataclass
class MeterReading:
    liters: int           # rounded to the nearest litre (halves round up)
    cubic_meters: float
    liters_exact: float = 0.0  # before rounding, to 0.1 L (from the smallest dial's pointer)
    drums: list = field(default_factory=list)
    dials: list = field(default_factory=list)
    confidence: float = 0.0
    warnings: list = field(default_factory=list)
    alignment: dict = field(default_factory=dict)

    def to_dict(self):
        return asdict(self)


class MeterReader:
    def __init__(self, config_path: str):
        self.config_path = config_path
        self.cfg = load_config(config_path)
        ref_path = os.path.join(self.cfg["_dir"], self.cfg["reference_image"])
        self.reference = cv2.imread(ref_path)
        if self.reference is None:
            raise FileNotFoundError(f"reference image not found: {ref_path}")
        # The calibrated positions only fit the exact photo they were measured on.
        expected = self.cfg.get("reference_md5")
        if expected and file_md5(ref_path) != expected:
            raise ValueError(
                f"{self.cfg['reference_image']} isn't the photo this calibration was made from, so the "
                f"drum and dial positions won't fit it. Put the original calibration photo back; to read "
                f"other photos, just pass them to 'read' (they never need to replace this file).")
        moving = [(d["center"][0] - d["hub_radius"] * 1.3, d["center"][1] - d["hub_radius"] * 1.3,
                   d["center"][0] + d["hub_radius"] * 1.3, d["center"][1] + d["hub_radius"] * 1.3)
                  for d in self.cfg["dials"]]
        moving += [(c["x0"] - 4, c["y0"] - 4, c["x1"] + 4, c["y1"] + 4) for c in self.cfg["drums"]["columns"]]
        if self.cfg.get("leak_indicator"):
            x, y, r = self.cfg["leak_indicator"]
            moving.append((x - r, y - r, x + r, y + r))
        self.aligner = Aligner(self.reference, [tuple(map(int, m)) for m in moving], face_circle(self.cfg))
        f = self.cfg.get("font", {})
        self.templates = DigitTemplates(self.cfg["drums"]["glyph_height"], f.get("name"), f.get("stroke", 0),
                                        f.get("width_scale", 1.0))
        self.pointers = self._pointer_templates()

    def _pointer_templates(self) -> list[PointerTemplate | None]:
        """
        Each pointer's shape from the calibration photo. Its angle comes from reading that photo with
        the dials decoded together (the geared reading), which is more exact than any one pointer.
        """
        gray = cv2.cvtColor(self.reference, cv2.COLOR_BGR2GRAY)  # already in the reference frame
        dials = [read_dial(gray, d) for d in self.cfg["dials"]]
        decode_dials(dials)
        out = []
        for d, res in zip(self.cfg["dials"], dials):
            if getattr(res, "_mask", None) is None:
                out.append(None)  # no pointer found in the calibration photo: fall back
                continue
            angle = (res._zero + res._sign * res.raw * 36.0) % 360.0
            out.append(PointerTemplate(res, angle, float(d["hub_radius"])))
        return out

    def read(self, img_bgr: np.ndarray, use_tesseract: bool = True, learn: bool = False) -> MeterReading:
        aligned, align_info = self.aligner.align(img_bgr)
        gray = cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY)
        self._last_aligned = aligned
        warnings = [align_info["warning"]] if "warning" in align_info else []

        dials = [read_dial(gray, d, t) for d, t in zip(self.cfg["dials"], self.pointers)]
        warnings += decode_dials(dials)
        # Dials were decoded together, so each value is consistent with the dial below.
        lower = None
        for d in reversed(dials):
            d.value = d.raw
            d.digit = int(math.floor(d.raw)) % 10 if lower is None else round(d.raw - lower / 10.0) % 10
            lower = d.raw

        # Drums, right to left. The wheel below says exactly how far each drum should be rolled,
        # so each drum only has to decide which of its 10 digits sits at that position.
        dcfg = self.cfg["drums"]
        modes = dcfg.get("carry") or (["step"] * (len(dcfg["columns"]) - 1) + ["continuous"])
        drums = [None] * len(dcfg["columns"])
        lower_value = dials[0].value if dials else 0.0  # everything below, as a fraction of a turn
        lower_pos = lower_value                          # where the wheel just below actually sits
        drum_quality = []
        for i in reversed(range(len(dcfg["columns"]))):
            c = dcfg["columns"][i]
            res, obs = read_drum(gray, c, dcfg, self.templates)
            drums[i] = res
            lf = lower_value / 10.0
            off = roll_offset(lower_pos, modes[i])
            scores = [res._score_at(t + off) for t in range(10)] if res.score > -1 else [0.0] * 10
            # Tesseract's vote, when a digit sits squarely in the window.
            if use_tesseract and (off < 0.12 or off > 0.88):
                glyph = extract_center_glyph(obs, c.get("line_y", dcfg["line_y"]) - c["y0"], dcfg["glyph_height"])
                t_read, conf = tesseract_digit(glyph)
                res.tesseract, res.tesseract_conf = t_read, conf
                if t_read is not None and conf >= 60:
                    scores[(t_read - round(off)) % 10] += 0.15 * conf / 100
            best = int(np.argmax(scores))
            runner = max(s for k, s in enumerate(scores) if k != best)
            free_digit = round(res.raw - off) % 10
            if free_digit != best and res.digit_score > 0.1:
                warnings.append(f"drum {i + 1}: looks like {res.raw:.1f} on its own, but {best + off:.1f} fits "
                                f"the wheel below; using {best}")
            if learn and res.tesseract is not None and res.tesseract_conf >= 85 \
                    and (res.tesseract - round(off)) % 10 == best and glyph is not None:
                DigitTemplates.save_learned(res.tesseract, glyph)
            res.digit, res.value = best, best + lf
            res.score = float(scores[best])
            drum_quality.append(float(np.clip((scores[best] - runner) / 0.15, 0, 1)))
            lower_value = res.value
            lower_pos = best + off

        drum_number = 0
        for d in drums:
            drum_number = drum_number * 10 + d.digit
        liters = drum_number * float(dcfg.get("liters_per_unit", 1000))
        for i, (d, dc) in enumerate(zip(dials, self.cfg["dials"])):
            last = i == len(dials) - 1
            liters += (d.value if last else d.digit) * float(dc["liters_per_digit"])

        # Confidence: how clearly each pointer and drum beat the alternatives, and drum match quality.
        parts = [d.quality for d in dials] + drum_quality + \
                [float(np.clip((r.score - 0.3) / 0.5, 0, 1)) for r in drums]
        confidence = float(np.mean(parts)) if parts else 0.0
        for d, dc in zip(dials, self.cfg["dials"]):
            white = burnt_white(gray, dc)
            if white > WASHED_OUT:
                # Nothing can be read from a hub that's burnt white, so the reading is a guess:
                # say so, and keep the confidence below what 'watch' accepts.
                warnings.append(f"dial {d.name}: {white:.0%} of it is burnt white (glare or too much light), so "
                                f"its pointer can't be seen; this reading can't be trusted")
                confidence = min(confidence, 0.3)
            elif d.quality < 0.3:
                warnings.append(f"dial {d.name}: pointer tip not clear")
        for i, r in enumerate(drums):
            if r.score < 0.35:
                warnings.append(f"drum {i + 1}: digits not clear (match {r.score:.2f})")

        return MeterReading(
            liters=round_liters(liters), cubic_meters=round(round_liters(liters) / 1000.0, 3),
            liters_exact=round(liters, 1),
            drums=[asdict(d) for d in drums], dials=[asdict(d) for d in dials],
            confidence=round(confidence, 3), warnings=warnings, alignment=align_info)

    def centred(self, img_bgr: np.ndarray, aspect: float = 4 / 3, margin: float = 1.35) -> np.ndarray:
        """The last photo read, cropped so the meter sits in the middle (aspect = width / height).
        The meter's face fills about 1/margin of the height; areas past the photo's edge are dark.
        Returns the photo unchanged if the last read didn't find the meter."""
        H, face = self.aligner.last_to_photo, self.aligner.face
        if H is None or not face:
            return img_bgr
        cx, cy, r = face
        ring = [[cx + r * math.cos(a), cy + r * math.sin(a)] for a in np.linspace(0, 2 * math.pi, 24, endpoint=False)]
        pts = cv2.perspectiveTransform(np.float32([[cx, cy]] + ring).reshape(-1, 1, 2), H).reshape(-1, 2)
        centre, edge = pts[0], pts[1:]
        half_h = float(np.max(np.abs(edge[:, 1] - centre[1]))) * margin
        half_w = max(half_h * aspect, float(np.max(np.abs(edge[:, 0] - centre[0]))) * margin)
        half_h = half_w / aspect
        x0, y0 = int(round(centre[0] - half_w)), int(round(centre[1] - half_h))
        x1, y1 = int(round(centre[0] + half_w)), int(round(centre[1] + half_h))
        ih, iw = img_bgr.shape[:2]
        pad = [max(0, -y0), max(0, y1 - ih), max(0, -x0), max(0, x1 - iw)]
        if any(pad):
            img_bgr = cv2.copyMakeBorder(img_bgr, *pad, cv2.BORDER_CONSTANT, value=(36, 20, 11))
            x0, x1, y0, y1 = x0 + pad[2], x1 + pad[2], y0 + pad[0], y1 + pad[0]
        return img_bgr[y0:y1, x0:x1]

    def debug_image(self, reading: MeterReading) -> np.ndarray:
        img = self._last_aligned.copy()
        dcfg = self.cfg["drums"]
        for c, d in zip(dcfg["columns"], reading.drums):
            cv2.rectangle(img, (c["x0"], c["y0"]), (c["x1"], c["y1"]), (0, 200, 255), 1)
            cv2.putText(img, f"{d['digit']}", (c["x0"] + 4, c["y0"] - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
            cv2.putText(img, f"{d['raw']:.2f}", (c["x0"], c["y1"] + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 0, 255), 1)
        cv2.line(img, (dcfg["columns"][0]["x0"], int(dcfg["line_y"])), (dcfg["columns"][-1]["x1"], int(dcfg["line_y"])),
                 (255, 0, 255), 1)
        for d, dc in zip(reading.dials, self.cfg["dials"]):
            c = tuple(int(v) for v in d["center"])
            t = tuple(int(v) for v in d["tip"])
            cv2.circle(img, c, int(dc["hub_radius"]), (0, 200, 255), 1)
            cv2.line(img, c, t, (0, 0, 255), 2)
            cv2.putText(img, f"{d['value']:.2f}", (c[0] + int(dc["hub_radius"]) + 4, c[1] - int(dc["hub_radius"])),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 2)
        cv2.putText(img, f"{reading.liters} L  (conf {reading.confidence:.2f})", (20, 40),
                    cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 255), 3)
        return img
