import numpy as np, cv2
from PIL import Image

def load_rgba(path):
    return np.array(Image.open(path).convert('RGBA'))

def cells(sheet, cols=4, rows=2):
    h, w = sheet.shape[:2]
    out = []
    for r in range(rows):
        for c in range(cols):
            x0, x1 = round(c * w / cols), round((c + 1) * w / cols)
            y0, y1 = round(r * h / rows), round((r + 1) * h / rows)
            out.append(sheet[y0:y1, x0:x1].copy())
    return out

def clean(rgba, min_alpha=8):
    """Keep the character blob (largest component, plus pieces touching it after a small dilation); drop dust."""
    a = rgba[..., 3]
    m = (a > min_alpha).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    if n <= 1:
        return rgba
    big = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    keep = (lab == big).astype(np.uint8)
    near = cv2.dilate(keep, np.ones((7, 7), np.uint8))
    for i in range(1, n):
        if i != big and stats[i, cv2.CC_STAT_AREA] > 400 and (near[lab == i]).any():
            keep[lab == i] = 1
    keep = cv2.dilate(keep, np.ones((3, 3), np.uint8)) & m
    out = rgba.copy()
    # interiors of the drafts sit at alpha 250-253 (slightly see-through); make them fully opaque
    lifted = np.clip(a.astype(np.float32) * 255.0 / 249.0, 0, 255).astype(np.uint8)
    out[..., 3] = np.where(keep > 0, lifted, 0)
    out[out[..., 3] == 0, :3] = 0
    return out

def bbox(a, t=128):
    ys, xs = np.where(a > t)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())

def clasp_center(rgba):
    """Centroid of the orange clasp (distinct hue)."""
    rgb = rgba[..., :3].astype(np.int32); a = rgba[..., 3]
    hsv = cv2.cvtColor(rgba[..., :3], cv2.COLOR_RGB2HSV)
    m = (a > 200) & (hsv[..., 0] >= 5) & (hsv[..., 0] <= 22) & (hsv[..., 1] > 120) & (hsv[..., 2] > 150)
    m = m.astype(np.uint8)
    n, lab, stats, cent = cv2.connectedComponentsWithStats(m)
    if n <= 1:
        return None
    # the clasp is two balls side by side; take components above 40px and average
    idx = [i for i in range(1, n) if stats[i, cv2.CC_STAT_AREA] > 0.25 * stats[1:, cv2.CC_STAT_AREA].max()]
    w = np.array([stats[i, cv2.CC_STAT_AREA] for i in idx], float)
    c = np.array([cent[i] for i in idx])
    return (c * w[:, None]).sum(0) / w.sum()

def over(rgba, bg=(120, 160, 120)):
    a = rgba[..., 3:4].astype(np.float32) / 255
    return (rgba[..., :3] * a + np.array(bg) * (1 - a)).astype(np.uint8)

CANVAS = 320
FEET_Y = 314.0     # bottom of the feet, same as the official 320x320 assets
CLASP_X = 168.0    # body centre line (official idle bbox centre ~164)
STAND_H = 259.0    # ear tip to sole, same as the official idle

def decontaminate(rgba, shrink=2):
    """Edge pixels of the drafts carry a dark matte (semi-alpha RGB ~110, plus a thin grey rim at alpha>=250).
    Rebuild edge colour by bleeding colour from the solid interior outward (normalized convolution); alpha unchanged."""
    a = rgba[..., 3]
    solid = cv2.erode((a >= 254).astype(np.uint8), np.ones((2 * shrink + 1, 2 * shrink + 1), np.uint8)) > 0
    w = solid.astype(np.float32)
    rgb = rgba[..., :3].astype(np.float32) * w[..., None]
    known_rgb, known_w = rgb.copy(), w.copy()
    need = (a > 0) & ~solid
    for _ in range(12):
        if not (need & (known_w == 0)).any():
            break
        s = cv2.blur(known_rgb, (3, 3)); sw = cv2.blur(known_w, (3, 3))
        grow = (known_w == 0) & (sw > 0)
        known_rgb[grow] = s[grow] / sw[grow][:, None]
        known_w[grow] = 1
    out = rgba.copy()
    out[need, :3] = np.clip(known_rgb[need], 0, 255).astype(np.uint8)
    out[a == 0, :3] = 0
    return out

def transform_for(ref_rgba):
    """Similarity transform (scale + translate) mapping this action's neutral frame onto the shared anchor."""
    x0, y0, x1, y1 = bbox(ref_rgba[..., 3])
    s = STAND_H / (y1 - y0)
    cx, _ = clasp_center(ref_rgba)
    tx = CLASP_X - cx * s
    ty = FEET_Y - y1 * s
    return np.array([[s, 0, tx], [0, s, ty]], np.float32)

def premul(rgba):
    f = rgba.astype(np.float32) / 255
    f[..., :3] *= f[..., 3:4]
    return f

def unpremul(f):
    out = f.copy()
    a = out[..., 3:4]
    out[..., :3] = np.where(a > 1e-4, out[..., :3] / np.maximum(a, 1e-4), 0)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)

def place(rgba, M, size=CANVAS):
    """Warp in premultiplied space with area-like filtering (supersample then downscale)."""
    k = 3
    Mk = M.copy() * k
    big = cv2.warpAffine(premul(rgba), Mk, (size * k, size * k), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    small = cv2.resize(big, (size, size), interpolation=cv2.INTER_AREA)
    return small  # premultiplied float
