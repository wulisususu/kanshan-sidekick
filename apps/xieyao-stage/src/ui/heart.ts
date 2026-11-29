/**
 * 同路人小屋 · 心事剧场（V5.0 Milestone 7 模块 1）。HTML 纸卡层，3D 世界里一个字都不写。
 *
 *   第 1 幕 轻开场：点一个心情（零打字）、可选补一句（只用于找同路人，不保存）、天气态度；「什么都不想」直接去听雨亭
 *   危机护栏：补充句命中高危表达 → 不检索、不进剧情，固定关怀页 + 写死的三条热线
 *   第 2 幕 亮窗见同路人：「看山说」一句 + 2–3 张知友人物卡（原话、赞同数如实读、评论区回应、可溯源）
 *   第 3 幕 诚实的「后来呢」：回答里写过后续就给原话，没有就如实说，不编结局；暴雨缓成细雨（不强行放晴）
 *   第 4 幕 换你来答：原话默认原样保留，「帮我理一理」只整理标点 / 分段 / 明显错字（可对比、可换回）；
 *          三个体面出口：写给自己（看山记得 + 过几天问问我）/ 写给下一个同路人（复制原话 + 打开知乎问题页）/ 不写了，晚安
 *          前两个出口：雨停 + 按真实本地时间换天色 + 点亮今晚的记忆灯；「晚安」不放晴
 *
 * 数据和出口都走 host.heart（桌面端：Mock 剧本 / Live 真实检索、加密存储）；没有宿主时用内置示意剧本，
 * 写给自己的话只留在这个页面里。
 */
import type { WeatherId } from '../painted/palette';
import { host, type HeartHost, type HeartNote } from '../host';
import {
  ATTITUDES, HOTLINES, MOODS, cleanNote, clearSkyAt, detectCrisis, displayName, easeWeather, extractFollowup, isLateNight, moodLabel,
  noFollowupLine, openingLine, tidyText, votesLine, weatherFor, NOTE_MAX, SAMPLE_TAG,
  type HeartStoriesResult, type HeartStory, type MoodId, type WeatherAttitude,
} from '../heart/logic';
import { sampleStories } from '../heart/samples';

export interface TheatreStage {
  weather(): WeatherId;
  setWeather(id: WeatherId): void;
  /** 退出剧场、转镜去听雨亭陪坐（天气不动） */
  goSit(): void;
  /** 点亮今晚的记忆灯（按当前天气上色） */
  lightLamp(w: WeatherId): void;
  /** 当前时间（调试可以拨钟） */
  now(): Date;
}

type Act = 'open' | 'crisis' | 'loading' | 'windows' | 'later' | 'reply' | 'done';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 网页原型（没有宿主）：示意剧本 + 本页暂存 */
const pageNotes: (HeartNote & { at: string })[] = [];
const standalone: HeartHost = {
  async stories(mood) {
    await new Promise((r) => setTimeout(r, 450));
    return { ok: true, stories: sampleStories(mood), source: 'sample', notice: null };
  },
  async saveSelf(note) {
    pageNotes.unshift({ ...note, at: new Date().toISOString() });
    return { ok: true, message: '网页原型：只记在这个页面里，关掉就没了' };
  },
  async openExternal(url) {
    if (!/^https:\/\/(www\.)?zhihu\.com\//.test(url)) return false;
    window.open(url, '_blank', 'noopener');
    return true;
  },
  async copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  },
  mode: () => 'mock',
};

export class HeartTheatre {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private memoryBox: HTMLElement;
  private unmountMemory: (() => void) | null = null;
  private act: Act = 'open';
  private mood: MoodId | null = null;
  private attitude: WeatherAttitude = 'auto';
  private stories: HeartStory[] = [];
  private result: HeartStoriesResult | null = null;
  private chosen: HeartStory | null = null;
  private draft = '';
  private original: string | null = null;
  private exit: 'self' | 'next' | 'night' | null = null;
  private seq = 0;
  private alive = true;

  constructor(private readonly stage: TheatreStage, private readonly back: () => void, private readonly h: HeartHost = host.heart ?? standalone) {
    const el = document.createElement('div');
    el.className = 'heart-theatre';
    el.innerHTML = `
      <div class="heart__tabs" role="tablist" aria-label="同路人小屋">
        <button type="button" role="tab" class="heart__tab" data-tab="stage" aria-selected="true">心事剧场</button>
        <button type="button" role="tab" class="heart__tab" data-tab="memory" aria-selected="false">看山记得</button>
      </div>
      <div class="heart__stage" role="tabpanel"></div>
      <div class="heart__memory" role="tabpanel" hidden></div>`;
    this.el = el;
    this.body = el.querySelector('.heart__stage')!;
    this.memoryBox = el.querySelector('.heart__memory')!;
    el.querySelector('.heart__tabs')!.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
      if (t) this.tab(t as 'stage' | 'memory');
    });
    this.body.addEventListener('click', (e) => this.onClick(e));
    this.renderOpen();
  }

  /** 换一幕：整张换掉，并把滚动位置放回顶上（点了下面的卡片再换幕，不能停在半截空白处） */
  private paint(html: string) {
    this.body.innerHTML = html;
    for (let e: HTMLElement | null = this.body; e && e !== document.body; e = e.parentElement) e.scrollTop = 0;
  }

  dispose() {
    this.alive = false;
    this.unmountMemory?.();
    this.unmountMemory = null;
  }

  /** 调试 / E2E：当前在哪一幕、选了什么 */
  state() {
    return {
      act: this.act, mood: this.mood, attitude: this.attitude, stories: this.stories.length, source: this.result?.ok ? this.result.source : null,
      chosen: this.chosen?.id ?? null, exit: this.exit, draft: this.draft, tab: this.memoryBox.hidden ? 'stage' : 'memory',
    };
  }

  tab(which: 'stage' | 'memory') {
    this.el.querySelectorAll<HTMLElement>('.heart__tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === which)));
    this.body.hidden = which !== 'stage';
    this.memoryBox.hidden = which !== 'memory';
    if (which === 'memory') this.renderMemory();
    else { this.unmountMemory?.(); this.unmountMemory = null; }
  }

  // ---------- 第 1 幕 ----------
  /** 深夜（01:00–04:59）推门：先轻轻说一句早点休息，只留「去听雨亭静坐」和「晚安」；真想看再点小字进第 1 幕 */
  private renderLate() {
    this.act = 'open';
    this.paint(`
      <section class="heart__act heart__act--late" data-act="late">
        <p class="ks-say ks-say--big"><b>看山说</b>夜深了，早点休息。</p>
        <div class="heart__row">
          <button type="button" class="btn-ink" data-go="sit">去听雨亭静坐</button>
          <button type="button" class="btn-link" data-go="night">晚安</button>
        </div>
        <button type="button" class="heart__quiet" data-go="open">还是想看看今晚亮着的窗</button>
      </section>`);
  }

  private renderOpen(skipLate = false) {
    if (!skipLate && isLateNight(this.stage.now())) { this.renderLate(); return; }
    this.act = 'open';
    const late = isLateNight(this.stage.now());
    this.paint(`
      <section class="heart__act heart__act--open" data-act="open">
        <p class="ks-say"><b>看山说</b>${late ? '夜深了，早点休息。想坐一会儿也行，点一个就好。' : '今晚想怎么过？点一个就好，不用打字。'}</p>
        <div class="heart__moods" role="radiogroup" aria-label="今晚的心情">
          ${MOODS.map((m) => `<button type="button" role="radio" class="chip" data-mood="${m.id}" aria-checked="${this.mood === m.id}">${m.label}</button>`).join('')}
        </div>
        <button type="button" class="heart__quiet" data-go="sit">什么都不想 · 去听雨亭坐坐</button>
        <label class="heart__note">
          <input type="text" maxlength="${NOTE_MAX}" placeholder="想多说一句也可以，不写也行" autocomplete="off" />
          <small>仅用于找同路人，不保存记录</small>
        </label>
        <div class="heart__att" role="radiogroup" aria-label="天气">
          <span>天气</span>
          ${ATTITUDES.map((a) => `<button type="button" role="radio" class="chip chip--sm" data-att="${a.id}" aria-checked="${this.attitude === a.id}">${a.label}</button>`).join('')}
        </div>
        <div class="heart__row">
          <button type="button" class="btn-ink" data-go="windows" ${this.mood ? '' : 'disabled'}>推开窗看看</button>
          <button type="button" class="btn-link" data-go="skip">跳过，随便看看</button>
        </div>
      </section>`);
    const input = this.body.querySelector<HTMLInputElement>('.heart__note input')!;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && this.mood) { e.preventDefault(); void this.openWindows(false); } });
  }

  // ---------- 危机护栏 ----------
  private renderCrisis() {
    this.act = 'crisis';
    this.paint(`
      <section class="heart__act heart__act--crisis" data-act="crisis" role="alert">
        <h3>先停一下，我们不往下走了</h3>
        <p>你刚才写的话，让看山有点担心你。如果你现在很难受，或者有伤害自己的念头，请现在就联系能帮上忙的人，他们愿意听你说。</p>
        <ul class="hotlines">
          ${HOTLINES.map((l) => `<li><span>${esc(l.name)}</span><b class="tel">${esc(l.tel)}</b></li>`).join('')}
        </ul>
        <p class="heart__fine">如果身边有可以信任的人，也请告诉 TA。遇到紧急危险，请直接拨打 120 或 110。</p>
        <div class="heart__row">
          <button type="button" class="btn-ink" data-go="sit">去听雨亭静坐</button>
          <button type="button" class="btn-link" data-go="back">回到岛上</button>
        </div>
      </section>`);
  }

  // ---------- 第 2 幕 ----------
  private async openWindows(skip: boolean) {
    const input = this.body.querySelector<HTMLInputElement>('.heart__note input');
    // 补充句：只在这一刻读出来用于拦截和检索，读完就丢（不进任何存储、不留在剧场状态里）
    const note = cleanNote(input?.value ?? '');
    if (input) input.value = '';
    if (detectCrisis(note)) { this.renderCrisis(); return; }
    const mood: MoodId = skip ? 'breathe' : this.mood ?? 'breathe';
    this.mood = mood;
    if (!skip) this.stage.setWeather(weatherFor(mood, this.attitude, this.stage.now()));
    this.act = 'loading';
    this.paint(`<section class="heart__act" data-act="loading"><p class="ks-say ks-say--wait"><b>看山说</b>我去街上看看，哪些窗还亮着……</p></section>`);
    const my = ++this.seq;
    let r: HeartStoriesResult;
    try {
      r = await this.h.stories(mood, note);
    } catch {
      r = { ok: false, reason: 'error', message: '找同路人的时候出了点岔子' };
    }
    if (!this.alive || my !== this.seq) return;
    if (!r.ok && r.reason === 'crisis') { this.renderCrisis(); return; }
    this.result = r;
    this.stories = r.ok ? r.stories.slice(0, 3) : [];
    this.renderWindows(r.ok ? r.notice : r.reason === 'error' ? `${r.message}。不找也没关系，可以先坐一会儿。` : null);
  }

  private card(s: HeartStory, focus = false): string {
    const votes = votesLine(s.voteUpCount);
    const { story } = extractFollowup(s.excerpt);
    const text = s.followup ? s.excerpt : story;
    const src = s.sample
      ? `<span class="heart-card__src">示意剧本 · 没有原文链接</span>`
      : `<button type="button" class="btn-link" data-open="${esc(s.url)}">去知乎看原回答</button>`;
    return `
      <article class="heart-card${focus ? ' heart-card--focus' : ''}" data-story="${esc(s.id)}">
        <header>
          <b class="heart-card__who">${esc(displayName(s))}</b>
          ${s.authorHeadline ? `<span class="heart-card__hl">${esc(s.authorHeadline)}</span>` : ''}
          ${s.sample ? `<span class="heart-card__tag">${SAMPLE_TAG}</span>` : ''}
        </header>
        <p class="heart-card__q">${esc(s.questionTitle)}</p>
        <blockquote class="heart-card__quote">${esc(text)}</blockquote>
        ${votes ? `<p class="heart-card__votes">${esc(votes)}</p>` : ''}
        ${s.comment ? `<p class="heart-card__cmt">评论区有人对 TA 说：“${esc(s.comment.content)}”</p>` : ''}
        <footer>${src}${focus ? '' : `<button type="button" class="chip chip--like" data-like="${esc(s.id)}">我更像 TA</button>`}</footer>
      </article>`;
  }

  private renderWindows(notice: string | null) {
    this.act = 'windows';
    const n = this.stories.length;
    const mode = this.result?.ok && this.result.source === 'sample' ? '<p class="heart__mode">示意剧本 · 演示数据，人物与原话为演示编写</p>' : '';
    this.paint(`
      <section class="heart__act heart__act--windows" data-act="windows">
        <p class="ks-say"><b>看山说</b>${esc(openingLine(this.mood ?? 'breathe', n, this.stage.now()))}</p>
        ${notice ? `<p class="heart__notice">${esc(notice)}</p>` : ''}
        ${mode}
        <div class="heart__cards">${this.stories.map((s) => this.card(s)).join('')}</div>
        ${n ? '<p class="heart__ask">这几扇窗里，你今晚更像哪一位？</p>' : ''}
        <div class="heart__row">
          ${n ? '<button type="button" class="btn-link" data-go="reply">都不太像，只是看看</button>' : '<button type="button" class="btn-ink" data-go="sit">去听雨亭坐坐</button><button type="button" class="btn-link" data-go="reply">换我说说</button>'}
        </div>
      </section>`);
  }

  // ---------- 第 3 幕 ----------
  private renderLater(s: HeartStory) {
    this.act = 'later';
    this.chosen = s;
    this.stage.setWeather(easeWeather(this.stage.weather()));
    const { followup: inText } = extractFollowup(s.excerpt);
    const followup = s.followup ?? inText;
    this.paint(`
      <section class="heart__act heart__act--later" data-act="later">
        ${this.card(s, true)}
        <div class="later">
          <h3>后来呢</h3>
          ${followup
            ? `<p class="later__lead">TA 后来在这条回答里写：</p><blockquote class="later__text" data-followup="yes">${esc(followup)}</blockquote>`
            : `<p class="later__none" data-followup="none">${esc(noFollowupLine(s))}</p>`}
        </div>
        <div class="heart__row">
          <button type="button" class="btn-ink" data-go="reply">换我说说</button>
          <button type="button" class="btn-link" data-go="sit">坐一会儿就好</button>
        </div>
      </section>`);
    // 小窗口里人物卡就占满一屏：把「后来呢」挪进视野（卡片往上滚一点就能再读）
    this.body.querySelector<HTMLElement>('.later')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- 第 4 幕 ----------
  private renderReply() {
    this.act = 'reply';
    const late = isLateNight(this.stage.now());
    this.paint(`
      <section class="heart__act heart__act--reply" data-act="reply">
        <p class="ks-say"><b>看山说</b>${late ? '夜深了，早点休息。' : ''}换你来答，今晚想留一句话吗？</p>
        <textarea class="heart__text" rows="4" maxlength="1000" placeholder="写什么都行，原话就是你的话">${esc(this.draft)}</textarea>
        <div class="heart__tidy">
          <button type="button" class="chip chip--sm" data-go="tidy">帮我理一理</button>
          <small>只整理标点、分段和明显错字，不改你的意思</small>
        </div>
        <div class="tidy" hidden></div>
        <div class="exits">
          <div class="exit">
            <button type="button" class="btn-ink" data-go="self">写给自己</button>
            <label class="exit__opt"><input type="checkbox" class="heart__revisit" /> 过几天问问我
              <select class="heart__days" aria-label="几天后问"><option value="3">3 天后</option><option value="7">7 天后</option></select></label>
            <small>存进「看山记得」，只在这台电脑上，不上传</small>
          </div>
          <div class="exit">
            <button type="button" class="btn-ink btn-ink--soft" data-go="next">写给下一个同路人</button>
            <small>明天也会有人在这个问题下难过。你留下的这句话，也许正好接住下一个同路人。（复制你的原话，打开知乎问题页，发不发由你）</small>
          </div>
          <div class="exit">
            <button type="button" class="btn-link" data-go="night">不写了，晚安</button>
          </div>
        </div>
        <p class="heart__msg" aria-live="polite"></p>
      </section>`);
    const ta = this.body.querySelector<HTMLTextAreaElement>('.heart__text')!;
    ta.addEventListener('input', () => { this.draft = ta.value; });
    setTimeout(() => ta.focus({ preventScroll: true }), 200);
  }

  private tidy() {
    const ta = this.body.querySelector<HTMLTextAreaElement>('.heart__text')!;
    const box = this.body.querySelector<HTMLElement>('.tidy')!;
    const raw = this.original ?? ta.value;
    const done = tidyText(raw);
    if (!raw.trim()) { this.msg('先写一句，再帮你理。'); return; }
    if (done === raw.trim()) { this.msg('看山看了看，不用改，原话就很好。'); return; }
    this.original = raw;
    box.hidden = false;
    box.innerHTML = `
      <div class="tidy__col"><b>原话</b><p class="tidy__raw">${esc(raw)}</p></div>
      <div class="tidy__col"><b>理了一下</b><p class="tidy__done">${esc(done)}</p></div>
      <div class="heart__row"><button type="button" class="chip chip--sm" data-go="use-tidy">用理过的</button><button type="button" class="chip chip--sm" data-go="use-raw">换回原话</button></div>`;
  }

  private msg(t: string) {
    const m = this.body.querySelector<HTMLElement>('.heart__msg');
    if (m) m.textContent = t;
  }

  private text(): string {
    return (this.body.querySelector<HTMLTextAreaElement>('.heart__text')?.value ?? this.draft).trim();
  }

  /** 前两个出口：雨停 + 按真实本地时间换天色 + 点亮今晚的记忆灯 */
  private clearUp() {
    const sky = clearSkyAt(this.stage.now());
    this.stage.setWeather(sky);
    this.stage.lightLamp(sky);
    return sky;
  }

  private async toSelf() {
    const text = this.text();
    if (!text) { this.msg('写一句再存吧；不想写也可以选「不写了，晚安」。'); return; }
    const revisit = this.body.querySelector<HTMLInputElement>('.heart__revisit')!.checked;
    const days = Number(this.body.querySelector<HTMLSelectElement>('.heart__days')!.value) === 7 ? 7 : 3;
    const like = this.chosen ? { name: displayName(this.chosen), question: this.chosen.questionTitle } : null;
    const r = await this.h.saveSelf({ mood: this.mood ?? 'breathe', text, revisitDays: revisit ? days : 0, like });
    if (!this.alive) return;
    if (!r.ok) { this.msg(r.message ?? '这次没存上，原话还在框里。'); return; }
    this.exit = 'self';
    this.draft = '';
    const sky = this.clearUp();
    this.renderDone(`存好了，${revisit ? `${days} 天后看山来问问你。` : '只在这台电脑上。'}`, sky, r.message ?? null);
  }

  private async toNext() {
    const text = this.text();
    if (!text) { this.msg('写一句再带过去吧。'); return; }
    const s = this.chosen ?? this.stories[0] ?? null;
    const copied = (await this.h.copy?.(text)) ?? false;
    const url = s ? s.questionUrl || s.url : '';
    const opened = url ? (await this.h.openExternal?.(url)) ?? false : false;
    if (!this.alive) return;
    this.exit = 'next';
    this.draft = '';
    const sky = this.clearUp();
    const parts = [copied ? '原话已经复制好了' : '没能自动复制，原话在下面，可以自己选中复制', opened ? '知乎的问题页也打开了' : ''].filter(Boolean).join('，');
    this.renderDone(`${parts}。发不发、怎么发，都由你。`, sky, null, copied ? null : text);
  }

  private night() {
    this.exit = 'night';
    this.act = 'done';
    // 零劝留、零评判；雨保持不变，不假装一切都好了
    this.paint(`
      <section class="heart__act heart__act--done" data-act="done">
        <p class="ks-say ks-say--big"><b>看山说</b>晚安。</p>
        <div class="heart__row">
          <button type="button" class="btn-link" data-go="sit">还是有点闷？去听雨亭再坐会儿</button>
          <button type="button" class="btn-link" data-go="back">回到岛上</button>
        </div>
      </section>`);
  }

  private renderDone(line: string, sky: WeatherId, extra: string | null, keepText: string | null = null) {
    this.act = 'done';
    const late = isLateNight(this.stage.now());
    this.paint(`
      <section class="heart__act heart__act--done" data-act="done" data-sky="${sky}">
        <p class="ks-say ks-say--big"><b>看山说</b>${esc(line)}</p>
        <p class="heart__fine">雨停了，${sky === 'night' ? '星星出来了' : '天边有晚霞'}。广场边今晚的那盏灯也点上了。</p>
        ${extra ? `<p class="heart__fine">${esc(extra)}</p>` : ''}
        ${keepText ? `<blockquote class="later__text">${esc(keepText)}</blockquote>` : ''}
        ${late ? '<p class="heart__fine">夜深了，早点休息。</p>' : ''}
        <div class="heart__row">
          <button type="button" class="btn-ink" data-go="back">回岛上看看那盏灯</button>
          ${this.exit === 'self' ? '<button type="button" class="btn-link" data-go="memory">看看「看山记得」</button>' : ''}
          ${late ? '<button type="button" class="btn-link" data-go="sit">去听雨亭静坐</button>' : ''}
        </div>
      </section>`);
  }

  private renderMemory() {
    this.unmountMemory?.();
    this.unmountMemory = null;
    this.memoryBox.textContent = '';
    if (this.h.mountMemory) { this.unmountMemory = this.h.mountMemory(this.memoryBox, () => this.tab('stage')); return; }
    this.memoryBox.innerHTML = `
      <p class="heart__fine">网页原型：写给自己的话只记在这个页面里，关掉就没了；桌面端会加密存在这台电脑上。</p>
      ${pageNotes.length ? `<ul class="notes">${pageNotes.map((n) => `<li><b>${esc(moodLabel(n.mood))}的一晚</b><p>${esc(n.text)}</p>${n.revisitDays ? `<small>${n.revisitDays} 天后问问</small>` : ''}</li>`).join('')}</ul>` : '<p class="heart__fine">还没有写给自己的话。</p>'}`;
  }

  private onClick(e: Event) {
    const t = e.target as HTMLElement;
    const moodBtn = t.closest<HTMLElement>('[data-mood]');
    if (moodBtn) {
      this.mood = moodBtn.dataset.mood as MoodId;
      this.body.querySelectorAll('[data-mood]').forEach((b) => b.setAttribute('aria-checked', String(b === moodBtn)));
      this.body.querySelector<HTMLButtonElement>('[data-go="windows"]')!.disabled = false;
      return;
    }
    const att = t.closest<HTMLElement>('[data-att]');
    if (att) {
      this.attitude = att.dataset.att as WeatherAttitude;
      this.body.querySelectorAll('[data-att]').forEach((b) => b.setAttribute('aria-checked', String(b === att)));
      return;
    }
    const like = t.closest<HTMLElement>('[data-like]');
    if (like) { const s = this.stories.find((x) => x.id === like.dataset.like); if (s) this.renderLater(s); return; }
    const open = t.closest<HTMLElement>('[data-open]');
    if (open) { void this.h.openExternal?.(open.dataset.open!); return; }
    const go = t.closest<HTMLElement>('[data-go]')?.dataset.go;
    if (!go) return;
    if (go === 'windows') void this.openWindows(false);
    else if (go === 'skip') void this.openWindows(true);
    else if (go === 'sit') this.stage.goSit();
    else if (go === 'back') this.back();
    else if (go === 'reply') this.renderReply();
    else if (go === 'tidy') this.tidy();
    else if (go === 'use-tidy' || go === 'use-raw') {
      const ta = this.body.querySelector<HTMLTextAreaElement>('.heart__text')!;
      ta.value = go === 'use-tidy' ? tidyText(this.original ?? ta.value) : this.original ?? ta.value;
      this.draft = ta.value;
      if (go === 'use-raw') { this.original = null; this.body.querySelector<HTMLElement>('.tidy')!.hidden = true; }
    } else if (go === 'self') void this.toSelf();
    else if (go === 'next') void this.toNext();
    else if (go === 'night') this.night();
    else if (go === 'open') this.renderOpen(true);
    else if (go === 'memory') this.tab('memory');
  }
}
