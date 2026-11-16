import sys, numpy as np, cv2, json
sys.path.insert(0, 'tools')
from common import bbox
def parts(f):
    a = f[..., 3]; g = cv2.cvtColor(f[..., :3], cv2.COLOR_RGB2GRAY)
    dark = ((g < 60) & (a > 200)).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(dark)
    head = [i for i in range(1, n) if cen[i][1] < 140]
    nose = max(head, key=lambda i: st[i, 4])
    eyes = [i for i in head if i != nose and st[i, 4] > 4]
    eye = min(eyes, key=lambda i: cen[i][0]) if eyes else None
    x0, y0, x1, y1 = bbox(a)
    body = (a[200, :] > 128).sum()  # width at belly line
    return dict(top=y0, feet=y1, nose=(round(cen[nose][0], 1), round(cen[nose][1], 1)), nose_d=round(2 * (st[nose, 4] / np.pi) ** .5, 1),
                eye=(round(cen[eye][0], 1), round(cen[eye][1], 1)) if eye else None, belly_w=int(body))
out = {}
for a in ['idle', 'greeting', 'wander', 'working', 'sleepy', 'celebrate']:
    fr = np.load(f'_{a}.npy')
    out[a] = {'first': parts(fr[0]), 'last': parts(fr[-1]), 'max_alpha_jump_first_last': int(np.abs(fr[0][..., 3].astype(int) - fr[-1][..., 3].astype(int)).max() > 128 and (np.abs(fr[0][..., 3].astype(int) - fr[-1][..., 3].astype(int)) > 128).sum())}
    edge = fr[..., 3]; semi = ((edge > 0) & (edge < 255))
    out[a]['edge_rgb_mean'] = [round(float(fr[..., c][semi & (fr[..., :3].mean(-1) > 60)].mean()), 1) for c in range(3)]
    out[a]['canvas'] = list(fr.shape[1:3])
    out[a]['touches_border'] = bool(edge[:, :, 0].any() or edge[:, :, -1].any() or edge[:, 0, :].any())
for k, v in out.items(): print(k, json.dumps(v, ensure_ascii=False))
