/** 当前生效的桌宠套装：读偏好与主进程报告的可用套装；undefined = 还在读取，null = 没有可用素材。 */
import { useEffect, useState } from 'react';
import { effectiveOutfit, type Outfit } from '../../../shared/pet/outfit';
import { bridge } from './bridge';

export function useOutfit(): Outfit | null | undefined {
  const [pref, setPref] = useState<Outfit | null>(null);
  const [available, setAvailable] = useState<Outfit[] | null>(null);
  useEffect(() => {
    let alive = true;
    void bridge.prefs.get().then((p) => alive && setPref(p.outfit));
    void bridge.app.info().then((i) => alive && setAvailable(i.outfits));
    const off = bridge.prefs.onChange((p) => setPref(p.outfit));
    return () => {
      alive = false;
      off();
    };
  }, []);
  if (pref === null || available === null) return undefined;
  return effectiveOutfit(pref, available);
}
