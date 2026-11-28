/**
 * 角落的两枚手绘小开关：环境音 / 轻音乐，各自独立（工作时可以只留雨声白噪音、关掉 BGM）。
 * 偏好记在本机；第一次打开不会突然出声——要等用户第一次点击 / 按键后才柔和淡入（audio/hub.ts）。
 */
import type { Soundscape } from '../audio/soundscape';

export function mountSoundToggles(sound: Soundscape): void {
  const box = document.createElement('div');
  box.className = 'sound';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', '声音');
  box.innerHTML = `
    <button type="button" class="sound__btn" data-k="ambient" aria-pressed="true" title="环境音：雨声、风、鸟鸣、虫鸣"><i aria-hidden="true">≋</i><span>环境音</span></button>
    <button type="button" class="sound__btn" data-k="music" aria-pressed="true" title="轻音乐：五声音阶的治愈小调"><i aria-hidden="true">♪</i><span>轻音乐</span></button>
  `;
  document.body.appendChild(box);
  const btns = [...box.querySelectorAll<HTMLButtonElement>('.sound__btn')];
  btns.forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const k = b.dataset.k as 'ambient' | 'music';
    sound.setPref(k, !sound.prefs[k]);
  }));
  for (const ev of ['pointerdown', 'wheel']) box.addEventListener(ev, (e) => e.stopPropagation());
  sound.subscribe((p) => btns.forEach((b) => b.setAttribute('aria-pressed', String(p[b.dataset.k as 'ambient' | 'music']))));
}
