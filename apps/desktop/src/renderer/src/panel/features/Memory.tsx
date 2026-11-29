/**
 * 看山记得（画板 13）：本机加密存储，不上传。
 * 保存失败（系统安全存储不可用）时不降级为明文，表单内容保留在窗口内。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, groupOf, localDay, type KanshanMemory, type MemoryDraft, type MemoryFailure } from '../../../../shared/memory';
import { MEMORY_ORIGIN_LABEL, memoryOrigin } from '../../../../shared/heart';
import { bridge } from '../../lib/bridge';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import { dateLabel } from '../../lib/format';
import { Banner, Button, ConfirmDialog, PanelPage, StateView, Tag } from '../../design-system';
import type { PageProps } from '../types';

type View = { kind: 'list' } | { kind: 'form'; draft: MemoryDraft } | { kind: 'detail'; id: string };

const FAIL_TEXT: Record<MemoryFailure, string> = {
  'storage-unavailable': '这台电脑的系统安全存储不可用，看山不会用明文保存你的记录。内容还在窗口里，可以稍后再试。',
  'io-error': '保存时出了问题，内容还在，可以再试一次。',
  'not-found': '这条记录已经不在了。',
  invalid: '先写下主题再保存。',
};

const emptyDraft = (topic = '', sourceTaskId: string | null = null): MemoryDraft => ({
  topic,
  choice: '',
  concerns: '',
  nextStep: '',
  revisitAt: addDays(localDay(new Date()), 14),
  sourceTaskId,
});

function TextField({ label, value, onChange, onBlur, rows = 2, max = 500, autoFocus }: { label: string; value: string; onChange: (v: string) => void; onBlur?: () => void; rows?: number; max?: number; autoFocus?: boolean }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <textarea className="textarea" rows={rows} maxLength={max} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
    </label>
  );
}

export function Memory({ intent, navigate, close, toast }: PageProps) {
  const [list, setList] = useState<KanshanMemory[] | null>(null);
  const [failure, setFailure] = useState<MemoryFailure | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [confirmDelete, setConfirmDelete] = useState<KanshanMemory | null>(null);
  /** 同步互斥锁：双击“记住了”不会创建两条重复记录（必须无条件调用 Hook）。 */
  const savingRef = useRef(false);
  const today = localDay(new Date());

  const load = useCallback(async () => {
    const r = await bridge.memory.list();
    if (r.ok) {
      setList(r.data);
      setFailure(null);
    } else {
      setList([]);
      setFailure(r.reason);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (intent.draft) setView({ kind: 'form', draft: { ...emptyDraft(intent.draft.topic ?? '', intent.draft.sourceTaskId ?? null), ...intent.draft } as MemoryDraft });
    else if (intent.memoryId) setView({ kind: 'detail', id: intent.memoryId });
  }, [intent.nonce, intent.draft, intent.memoryId]);

  // 草稿（P1 连续性）：表单内容防抖保存；“记一条”时先恢复上次没写完的（intent.draft 带入路径优先，它本身就是新内容）。
  useEffect(() => {
    if (view.kind !== 'form') return;
    const { topic, choice, concerns, nextStep, revisitAt } = view.draft;
    if (![topic, choice, concerns, nextStep].some((s) => s.trim())) {
      clearDraft('memory-form');
      return;
    }
    saveDraft('memory-form', JSON.stringify({ topic, choice, concerns, nextStep, revisitAt }));
  }, [view]);

  const openForm = useCallback(async () => {
    const saved = await loadDraft<Partial<MemoryDraft>>('memory-form', (v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
      const o = v as Record<string, unknown>;
      const out: Partial<MemoryDraft> = {};
      for (const k of ['topic', 'choice', 'concerns', 'nextStep'] as const) if (typeof o[k] === 'string') out[k] = o[k] as string;
      if (typeof o.revisitAt === 'string') out.revisitAt = o.revisitAt;
      return Object.keys(out).length ? out : null;
    });
    setView({ kind: 'form', draft: { ...emptyDraft(), ...(saved ?? {}) } as MemoryDraft });
  }, []);

  const groups = useMemo(() => {
    const g = { due: [] as KanshanMemory[], upcoming: [] as KanshanMemory[], muted: [] as KanshanMemory[] };
    for (const m of list ?? []) g[groupOf(m, today)].push(m);
    g.upcoming.sort((a, b) => (a.revisitAt ?? '').localeCompare(b.revisitAt ?? ''));
    return g;
  }, [list, today]);

  // ---------- 表单 ----------
  if (view.kind === 'form') {
    const d = view.draft;
    const set = (patch: Partial<MemoryDraft>) => setView({ kind: 'form', draft: { ...d, ...patch } });
    const save = async () => {
      if (savingRef.current) return;
      savingRef.current = true;
      try {
        const r = await bridge.memory.create(d);
        if (!r.ok) {
          setFailure(r.reason);
          return;
        }
        setFailure(null);
        // 已经记下了：表单草稿完成使命
        clearDraft('memory-form');
        toast('记住了');
        await load();
        setView({ kind: 'list' });
      } finally {
        savingRef.current = false;
      }
    };
    return (
      <PanelPage
        title="让看山记住"
        onBack={() => setView({ kind: 'list' })}
        onClose={close}
        footer={
          <>
            <span className="t-meta grow">只保存在这台电脑上</span>
            <Button variant="text" onClick={() => { clearDraft('memory-form'); setView({ kind: 'list' }); }}>放弃</Button>
            <Button variant="primary" disabled={!d.topic.trim()} onClick={() => void save()}>记住了</Button>
          </>
        }
      >
        {failure && <Banner tone="err" actions={<Button size="sm" onClick={() => void save()}>再试一次</Button>}>{FAIL_TEXT[failure]}</Banner>}
        {d.sourceTaskId && <p className="t-meta">来自“帮我拿主意”</p>}
        <TextField label="主题" value={d.topic} onChange={(topic) => set({ topic })} max={120} autoFocus={!d.topic} />
        <TextField label="当时的想法 / 选择" value={d.choice} onChange={(choice) => set({ choice })} />
        <TextField label="还在担心什么" value={d.concerns} onChange={(concerns) => set({ concerns })} />
        <TextField label="下一步" value={d.nextStep} onChange={(nextStep) => set({ nextStep })} />
        <label className="field">
          <span className="field__label">什么时候问问你</span>
          <input className="input" type="date" value={d.revisitAt ?? ''} min={today} onChange={(e) => set({ revisitAt: e.target.value || null })} />
          <span className="field__hint">到了这天，你回到电脑前时看山会提醒一次；留空就不提醒。</span>
        </label>
      </PanelPage>
    );
  }

  // ---------- 详情 ----------
  if (view.kind === 'detail') {
    const m = list?.find((x) => x.memoryId === view.id);
    if (!m) {
      return (
        <PanelPage title="看山记得" onBack={() => setView({ kind: 'list' })} onClose={close}>
          {list === null ? <p className="t-meta">正在读取…</p> : <StateView action="wander" title="这条记录已经不在了" actions={<Button onClick={() => setView({ kind: 'list' })}>回到列表</Button>} />}
        </PanelPage>
      );
    }
    return <Detail key={m.memoryId} m={m} today={today} onBack={() => setView({ kind: 'list' })} close={close} onChanged={load} onDelete={() => setConfirmDelete(m)} confirmDelete={confirmDelete} setConfirmDelete={setConfirmDelete} toast={toast} navigate={navigate} />;
  }

  // ---------- 列表 ----------
  const total = list?.length ?? 0;
  const Group = ({ title, items }: { title: string; items: KanshanMemory[] }) =>
    items.length === 0 ? null : (
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <p className="section-title">{title} · {items.length}</p>
        {items.map((m) => (
          <button key={m.memoryId} type="button" className="list-item" onClick={() => setView({ kind: 'detail', id: m.memoryId })}>
            <div className="grow">
              <p className="clamp-2" style={{ margin: 0, fontSize: 14, fontWeight: 700, lineHeight: '21px' }}>{m.topic}</p>
              <p className="t-meta">
                {m.revisitAt && m.status === 'active' ? `下次问问：${m.revisitAt === today ? '今天' : m.revisitAt}` : '不提醒'}
                {MEMORY_ORIGIN_LABEL[memoryOrigin(m)] ? ` · ${MEMORY_ORIGIN_LABEL[memoryOrigin(m)]}` : ''}
              </p>
            </div>
          </button>
        ))}
      </div>
    );

  return (
    <PanelPage
      title="看山记得"
      onClose={close}
      footer={
        <>
          <span className="t-meta grow">只保存在这台电脑上，不会上传</span>
          <Button variant="primary" disabled={failure === 'storage-unavailable'} onClick={() => void openForm()}>
            记一条
          </Button>
        </>
      }
    >
      {failure && <Banner tone="err">{FAIL_TEXT[failure]}</Banner>}
      {list === null ? (
        <p className="t-meta">正在读取…</p>
      ) : total === 0 && !failure ? (
        <StateView action="wander" title="还没有记住什么" text="在“帮我拿主意”的结果里点“让看山记住”，到了日子看山会来问问你后来怎么样了。" actions={<Button onClick={() => navigate('decision')}>去帮我拿主意</Button>} />
      ) : (
        <>
          <Group title="该问问了" items={groups.due} />
          <Group title="之后会问" items={groups.upcoming} />
          <Group title="不提醒" items={groups.muted} />
        </>
      )}
    </PanelPage>
  );
}

function Detail({ m, today, onBack, close, onChanged, onDelete, confirmDelete, setConfirmDelete, toast, navigate }: {
  m: KanshanMemory;
  today: string;
  onBack: () => void;
  close: () => void;
  onChanged: () => Promise<void>;
  onDelete: () => void;
  confirmDelete: KanshanMemory | null;
  setConfirmDelete: (m: KanshanMemory | null) => void;
  toast: PageProps['toast'];
  navigate: PageProps['navigate'];
}) {
  const [d, setD] = useState({ topic: m.topic, choice: m.choice, concerns: m.concerns, nextStep: m.nextStep, revisitAt: m.revisitAt });
  const [failure, setFailure] = useState<MemoryFailure | null>(null);

  // 字段直接可改，离开输入框时自动保存
  const save = async (patch: Partial<typeof d> & { status?: KanshanMemory['status'] }) => {
    const r = await bridge.memory.update(m.memoryId, patch);
    if (!r.ok) {
      setFailure(r.reason);
      return false;
    }
    setFailure(null);
    await onChanged();
    return true;
  };

  const due = groupOf(m, today) === 'due';
  return (
    <PanelPage
      title={m.topic}
      onBack={onBack}
      onClose={close}
      tag={due ? <Tag tone="play">该问问了</Tag> : undefined}
      footer={
        <>
          <Button variant="text" onClick={onDelete}>删除</Button>
          <span className="grow" />
          {m.status === 'active' ? (
            <>
              <Button size="sm" onClick={async () => (await save({ revisitAt: addDays(today, 1) })) && toast('明天再问你')}>明天再问</Button>
              <Button size="sm" onClick={async () => (await save({ status: 'muted' })) && toast('不再提醒这条')}>不再提醒</Button>
            </>
          ) : (
            <Button size="sm" onClick={async () => (await save({ status: 'active', revisitAt: d.revisitAt ?? addDays(today, 7) })) && toast('恢复提醒')}>恢复提醒</Button>
          )}
        </>
      }
    >
      {failure && <Banner tone="err">{FAIL_TEXT[failure]}</Banner>}
      {memoryOrigin(m) === 'decision' && (
        <div className="row">
          <span className="t-meta grow">{MEMORY_ORIGIN_LABEL.decision}</span>
          <Button size="sm" variant="link" onClick={() => navigate('decision', { taskId: m.sourceTaskId! })}>
            再看一次那份整理
          </Button>
        </div>
      )}
      {memoryOrigin(m) === 'heart' && (
        <div className="row">
          <span className="t-meta grow">{MEMORY_ORIGIN_LABEL.heart} · 那晚写给自己的话</span>
          {/* 打开水彩小岛（已经开着就聚焦）：面板 ↔ 小岛的记忆回访 */}
          <Button size="sm" variant="link" onClick={() => void bridge.stage.open()}>
            去小岛坐坐
          </Button>
        </div>
      )}
      <TextField label="主题" value={d.topic} max={120} onChange={(topic) => setD({ ...d, topic })} onBlur={() => d.topic.trim() && void save({ topic: d.topic })} />
      <TextField label="当时的想法 / 选择" value={d.choice} onChange={(choice) => setD({ ...d, choice })} onBlur={() => void save({ choice: d.choice })} />
      <TextField label="还在担心什么" value={d.concerns} onChange={(concerns) => setD({ ...d, concerns })} onBlur={() => void save({ concerns: d.concerns })} />
      <TextField label="下一步" value={d.nextStep} onChange={(nextStep) => setD({ ...d, nextStep })} onBlur={() => void save({ nextStep: d.nextStep })} />
      <label className="field">
        <span className="field__label">下次问问</span>
        <input className="input" type="date" value={d.revisitAt ?? ''} onChange={(e) => setD({ ...d, revisitAt: e.target.value || null })} onBlur={() => void save({ revisitAt: d.revisitAt })} />
      </label>
      <p className="t-meta">记于 {dateLabel(m.createdAt)} · 最后修改 {dateLabel(m.updatedAt)}</p>
      {confirmDelete && (
        <ConfirmDialog
          title="删除这条记忆？"
          body={<>“{confirmDelete.topic}”会从这台电脑上永久删除，无法恢复。</>}
          confirmLabel="删除"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={async () => {
            const r = await bridge.memory.remove(confirmDelete.memoryId);
            setConfirmDelete(null);
            if (!r.ok) {
              setFailure(r.reason);
              return;
            }
            await onChanged();
            toast('已删除');
            onBack();
          }}
        />
      )}
    </PanelPage>
  );
}
