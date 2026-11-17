"""Build the aurora pet animations from the keyframe sheets. Usage: build.py <repo root> <out dir>. See assets/aurora/README.md."""
import sys, os, json
import numpy as np, cv2
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from common import *

FPS = 20
WORK = 2  # interpolate at 2x, then downscale

def ease(t):
    return t * t * (3 - 2 * t)  # smoothstep: slow in / slow out at every key pose

def to_gray(pm):
    # composite over mid grey so silhouettes and dark limbs are both trackable
    rgb = pm[..., :3] + 0.55 * (1 - pm[..., 3:4])
    return cv2.cvtColor((np.clip(rgb, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)

_dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
_dis.setFinestScale(0)

def flow(a, b):
    return _dis.calc(to_gray(a), to_gray(b), None)

def warp(img, f):
    h, w = f.shape[:2]
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    return cv2.remap(img, gx + f[..., 0], gy + f[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

def inbetween(a, b, fab, fba, t):
    # Super SloMo style intermediate flow approximation
    ft0 = -(1 - t) * t * fab + t * t * fba
    ft1 = (1 - t) * (1 - t) * fab - t * (1 - t) * fba
    wa, wb = warp(a, ft0), warp(b, ft1)
    lin = (1 - t) * wa + t * wb
    # Where the two warps disagree (occlusion: an arm coming out from under the cape, a foot crossing the
    # body) a cross-fade leaves a see-through ghost. There, switch from A to B over the middle of the
    # transition instead, like a hand-drawn breakdown; elsewhere keep the smooth blend.
    la = wa[..., :3].mean(-1) + (1 - wa[..., 3]) * 0.55
    lb = wb[..., :3].mean(-1) + (1 - wb[..., 3]) * 0.55
    d = np.maximum(np.abs(wa[..., 3] - wb[..., 3]), np.abs(la - lb))
    m = np.clip((d - 0.18) / 0.22, 0, 1)
    m = cv2.GaussianBlur(cv2.dilate(m, np.ones((5, 5), np.uint8)), (7, 7), 0)[..., None]
    s = np.clip((t - 0.38) / 0.24, 0, 1); s = s * s * (3 - 2 * s)
    hard = (1 - s) * wa + s * wb
    return lin * (1 - m) + hard * m

def down(pm):
    return cv2.resize(pm, (CANVAS, CANVAS), interpolation=cv2.INTER_AREA)

def keyframes(sheet_path):
    cs = [decontaminate(clean(c)) for c in cells(load_rgba(sheet_path))]
    M = transform_for(cs[0])
    Mw = M * WORK
    return [cv2.warpAffine(premul(c), Mw, (CANVAS * WORK, CANVAS * WORK), flags=cv2.INTER_AREA if WORK == 1 else cv2.INTER_LINEAR) for c in cs]

def sequence(keys, segs):
    """segs: list of (from_key, to_key, frames, hold_frames_before)."""
    out = []
    cache = {}
    for a, b, n, hold in segs:
        for _ in range(hold):
            out.append(down(keys[a]))
        if a == b:
            continue
        if (a, b) not in cache:
            cache[(a, b)] = (flow(keys[a], keys[b]), flow(keys[b], keys[a]))
        fab, fba = cache[(a, b)]
        for j in range(n):
            t = ease(j / n)
            out.append(down(keys[a]) if j == 0 else down(inbetween(keys[a], keys[b], fab, fba, t)))
    return out

def cycle(order, per, holds=None):
    holds = holds or {}
    segs = []
    for i, k in enumerate(order):
        nxt = order[(i + 1) % len(order)]
        segs.append((k, nxt, per.get(k, per['*']) if isinstance(per, dict) else per, holds.get(k, 0)))
    return segs

# ---------- idle: neutral pose + breathing + blink ----------

def find_eye(pm):
    """Eye = small dark blob on the white face, left of the nose."""
    rgb = unpremul(pm)
    a = rgb[..., 3]; g = cv2.cvtColor(rgb[..., :3], cv2.COLOR_RGB2GRAY)
    dark = ((g < 70) & (a > 200)).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(dark)
    H = pm.shape[0]
    cands = [i for i in range(1, n) if 20 < st[i, cv2.CC_STAT_AREA] < 0.004 * H * H and cen[i][1] < 0.45 * H]
    i = max(cands, key=lambda i: -cen[i][0])  # leftmost small dark blob in the head
    x, y, w, h = st[i, :4]
    return x, y, w, h

def blink_frames(neutral):
    x, y, w, h = find_eye(neutral)
    pad = max(w, h)
    rgb = unpremul(neutral)
    mask = np.zeros(rgb.shape[:2], np.uint8)
    cv2.ellipse(mask, (x + w // 2, y + h // 2), (w // 2 + 3, h // 2 + 3), 0, 0, 360, 255, -1)
    face = rgb.copy()
    face[..., :3] = cv2.inpaint(rgb[..., :3], mask, 5, cv2.INPAINT_TELEA)
    eye = rgb[y - pad:y + h + pad, x - pad:x + w + pad].copy()
    def with_eye(scale_y):
        out = face.copy()
        if scale_y <= 0.18:
            # closed: a soft dark dash slightly below centre (same tone as the eye)
            c = (x + w // 2, y + int(h * 0.62))
            col = tuple(int(v) for v in rgb[y + h // 2, x + w // 2, :3])
            layer = np.zeros_like(out[..., :3]); m = np.zeros(out.shape[:2], np.float32)
            cv2.ellipse(m, c, (max(2, int(w * 0.62)), max(1, int(h * 0.11))), 0, 0, 360, 1.0, -1, cv2.LINE_AA)
            m = cv2.GaussianBlur(m, (3, 3), 0)
            out[..., :3] = (out[..., :3] * (1 - m[..., None]) + np.array(col) * m[..., None]).astype(np.uint8)
            return premul(out)
        eh = max(2, int(round(eye.shape[0] * scale_y)))
        e = cv2.resize(eye, (eye.shape[1], eh), interpolation=cv2.INTER_AREA)
        ey = y + h // 2 - eh // 2 + int((1 - scale_y) * h * 0.25)
        region = out[ey:ey + eh, x - pad:x + w + pad]
        g = cv2.cvtColor(e[..., :3], cv2.COLOR_RGB2GRAY).astype(np.float32)
        m = np.clip((200 - g) / 120, 0, 1)[..., None]  # only the dark pupil pixels
        region[..., :3] = (region[..., :3] * (1 - m) + e[..., :3] * m).astype(np.uint8)
        return premul(out)
    return with_eye

def breathe(pm, amt):
    """Gentle squash/stretch anchored at the soles: taller + slightly narrower on inhale."""
    H = pm.shape[0]
    feet = FEET_Y * WORK
    cx = CLASP_X * WORK
    sy, sx = 1 + amt, 1 - amt * 0.6
    M = np.array([[sx, 0, cx - sx * cx], [0, sy, feet - sy * feet]], np.float32)
    return cv2.warpAffine(pm, M, (H, H), flags=cv2.INTER_LINEAR)

def idle(keys, seconds=5.0):
    neutral = keys[0]
    eye = blink_frames(neutral)
    n = int(seconds * FPS)
    blink_at = int(3.4 * FPS)
    blink = {blink_at: 0.45, blink_at + 1: 0.0, blink_at + 2: 0.0, blink_at + 3: 0.5}
    frames = []
    for i in range(n):
        base = eye(blink[i]) if i in blink else neutral
        amt = 0.011 * (0.5 - 0.5 * np.cos(2 * np.pi * i / (n / 2)))  # two breaths per loop
        frames.append(down(breathe(base, amt)))
    return frames

# ---------- output ----------

def save(frames, path_webp, path_gif=None):
    imgs = [Image.fromarray(unpremul(f), 'RGBA') for f in frames]
    imgs[0].save(path_webp, save_all=True, append_images=imgs[1:], duration=int(1000 / FPS), loop=0,
                 lossless=False, quality=88, alpha_quality=100, method=4, minimize_size=False, allow_mixed=False)

ACTIONS = {
    # action: (sheet, file prefix, builder)
    'greeting': ('greeting', '打招呼'),
    'wander': ('wander', '晃悠'),
    'working': ('working', '电脑'),
    'sleepy': ('sleepy', '瞌睡'),
    'celebrate': ('celebrate', '运球'),
}

def plans(keys_by):
    return {
        # 4 s: wave cycle; hold the raised-arm poses a little
        'greeting': cycle(list(range(8)), {'*': 9}, {3: 2, 4: 2, 0: 2}),
        # 3 s: one sway loop
        'wander': cycle(list(range(8)), {'*': 7}, {0: 1, 4: 1, 2: 1, 6: 1}),
        # 6 s: subtle typing, keys are close so long smooth segments
        'working': cycle(list(range(8)), {'*': 14}, {0: 1, 2: 1, 4: 1, 6: 1}),
        # 5 s: nod off, rest with eyes closed, wake
        'sleepy': cycle(list(range(8)), {'*': 9, 3: 12, 4: 10}, {0: 4, 3: 6, 4: 6}),
        # 4 s: hop and kick
        'celebrate': cycle(list(range(8)), {'*': 8, 3: 9, 4: 9}, {0: 4, 3: 2, 4: 2}),
    }

def main(repo, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    sheets = os.path.join(repo, 'assets', 'aurora-draft', 'source-sheets')
    keys_by = {a: keyframes(os.path.join(sheets, s + '.png')) for a, (s, _) in ACTIONS.items()}
    report = {}
    p = plans(keys_by)
    built = {'idle': idle(keys_by['greeting'])}
    for a in ACTIONS:
        built[a] = sequence(keys_by[a], p[a])
    names = {'idle': '待机', **{a: pre for a, (_, pre) in ACTIONS.items()}}
    for a, frames in built.items():
        path = os.path.join(out_dir, f'{names[a]}_极光.webp')
        save(frames, path)
        report[a] = {'frames': len(frames), 'seconds': round(len(frames) / FPS, 2), 'bytes': os.path.getsize(path)}
        np.save(os.path.join(out_dir, '..', f'_{a}.npy'), np.stack([unpremul(f) for f in frames]))
    print(json.dumps(report, ensure_ascii=False, indent=1))

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
