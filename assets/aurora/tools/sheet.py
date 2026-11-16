import sys, numpy as np, cv2
from PIL import Image
sys.path.insert(0, 'tools')
from common import over
a, start, count, step, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
fr = np.load(f'_{a}.npy')
idx = [i % len(fr) for i in range(start, start + count * step, step)]
tiles = []
for i in idx:
    t = over(fr[i], (225, 228, 233)); cv2.putText(t, str(i), (6, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (200, 0, 0), 2)
    tiles.append(cv2.resize(t, (200, 200), interpolation=cv2.INTER_AREA))
cols = 8
rows = [np.concatenate(tiles[r * cols:(r + 1) * cols] + [np.zeros_like(tiles[0])] * (cols - len(tiles[r * cols:(r + 1) * cols])), 1) for r in range((len(tiles) + cols - 1) // cols)]
Image.fromarray(np.concatenate(rows, 0)).save(out)
