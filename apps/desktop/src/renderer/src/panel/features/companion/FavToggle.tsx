/**
 * 「收藏 / 已收藏」轻按钮：一键收进看山本地收藏，再点取消。不弹窗、不打断，状态就地切换。
 */
import { useEffect, useRef, useState } from 'react';
import type { LocalFavDraft } from '../../../../../shared/companion/types';
import { IconBookmark } from '../../../design-system/icons';
import { ensureLocalFavs, isSaved, toggleLocalFav, useLocalFavs } from '../../../lib/local-favs';

export function FavToggle({ draft, label = '收藏' }: { draft: LocalFavDraft; label?: string }) {
  const keys = useLocalFavs((s) => s.keys);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  useEffect(() => ensureLocalFavs(), []);
  const saved = isSaved(keys, draft);
  const toggle = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await toggleLocalFav(draft);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`fav-toggle${saved ? ' fav-toggle--on' : ''}`}
      aria-pressed={saved}
      aria-label={saved ? `已收藏：${draft.title}（再点取消）` : `${label}：${draft.title}`}
      title={saved ? '已收进看山收藏，再点取消' : '收进看山收藏，以后看山会主动帮你回顾和延伸'}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <IconBookmark width={13} height={13} fill={saved ? 'currentColor' : 'none'} />
      {saved ? '已收藏' : label}
    </button>
  );
}
