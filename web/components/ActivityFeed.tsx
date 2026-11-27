import { useEffect, useState } from 'react';
import { Brain, Wrench, Terminal, PenLine, AlertTriangle, Clock } from 'lucide-react';
import type { ActivityItem } from '../../shared/types';

export function ElapsedTimer({ startedAt, active }: { startedAt: string; active: boolean }) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000))
  );

  useEffect(() => {
    if (!active) return;
    const base = new Date(startedAt).getTime();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startedAt, active]);

  if (!active) return null;
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');
  return (
    <span className="elapsed-pill">
      <Clock size={11} />
      {mm}:{ss}
    </span>
  );
}

function kindIcon(kind: ActivityItem['kind']) {
  switch (kind) {
    case 'thinking':
      return <Brain size={12} color="#d2b3ff" />;
    case 'tool':
      return <Wrench size={12} color="#8cc5ff" />;
    case 'text':
      return <PenLine size={12} color="#7ee787" />;
    case 'warn':
      return <AlertTriangle size={12} color="#f2cc60" />;
    default:
      return <Terminal size={12} color="#8b98ab" />;
  }
}

interface ActivityFeedProps {
  items?: ActivityItem[];
  running: boolean;
}

export function ActivityFeed({ items, running }: ActivityFeedProps) {
  if (!items || items.length === 0) return null;

  const list = (
    <div className="activity-feed">
      {items.map((item, idx) => (
        <div key={idx} className={`activity-row activity-kind-${item.kind}`}>
          <span className="activity-time">{item.time}</span>
          <span className="activity-icon">{kindIcon(item.kind)}</span>
          <span className="activity-text">{item.text}</span>
        </div>
      ))}
    </div>
  );

  if (running) {
    return list;
  }

  return (
    <details className="activity-details">
      <summary>진행 활동 로그 ({items.length}건)</summary>
      {list}
    </details>
  );
}
