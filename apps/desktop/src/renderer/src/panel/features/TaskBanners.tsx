/** 连接状态 / 等待提示横幅（INTERACTION_MAP 9.4、9.6）。提示都不会取消任务。 */
import { useState } from 'react';
import { waitHint, type TaskView } from '../../../../shared/task/model';
import { isTerminal } from '../../../../shared/api/types';
import { bridge } from '../../lib/bridge';
import { Banner, Button } from '../../design-system';

export function TaskBanners({ task, now, onCancel, noun }: { task: TaskView; now: number; onCancel: () => void; noun: '回答' | '整理结果' }) {
  const [keepWaitingAt, setKeepWaitingAt] = useState<number | null>(null);
  if (isTerminal(task.status)) return null;
  if (task.stream === 'disconnected') {
    return (
      <Banner tone="warn" actions={<Button size="sm" onClick={() => void bridge.tasks.resync(task.taskId)}>重新连接</Button>}>
        连接断了，暂时拿不到这次{noun}，任务没有被取消。{task.notFound ? '服务端已查不到这个任务（可能超过保留期，或重启后会话没能续上），结果未知；不会自动重新提交，需要的话可以重新发起。' : '已显示的内容不会丢。'}
      </Banner>
    );
  }
  if (task.stream === 'reconnecting') return <Banner tone="warn">网络不太稳，正在重连…已显示的内容不会丢。</Banner>;
  const hint = waitHint(task, now);
  if (hint === 'long' && (keepWaitingAt === null || now - keepWaitingAt > 180_000)) {
    return (
      <Banner
        tone="neutral"
        actions={
          <>
            <Button size="sm" onClick={() => setKeepWaitingAt(now)}>继续等待</Button>
            <Button size="sm" variant="text" onClick={onCancel}>取消</Button>
          </>
        }
      >
        这次等得比较久。可以继续等，也可以取消。
      </Banner>
    );
  }
  if (hint === 'slow') return <Banner tone="neutral">还在等服务端回复，可以先看已有内容。</Banner>;
  if (hint === 'analysis-slow') return <Banner tone="neutral">比平时慢一些，可以先看证据。</Banner>;
  return null;
}
