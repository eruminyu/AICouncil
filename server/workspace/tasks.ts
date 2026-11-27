import type { TaskItem } from '../../shared/types.js';

const CHECKBOX_RE = /^\s*-\s*\[([ xX])\]\s*(.+)$/;
const ID_PREFIX_RE = /^\[([A-Za-z0-9_-]+)\]\s*(.+)$/;

export function parseTasksMarkdown(markdown: string, previousTasks: TaskItem[] = []): TaskItem[] {
  const prevById = new Map(previousTasks.map((t) => [t.id, t]));
  const lines = markdown.split(/\r?\n/);
  const items: TaskItem[] = [];
  let seq = 1;

  for (const line of lines) {
    const m = CHECKBOX_RE.exec(line);
    if (!m) continue;

    const completed = m[1].toLowerCase() === 'x';
    let rest = m[2].trim();
    let id = `T${seq}`;

    const idMatch = ID_PREFIX_RE.exec(rest);
    if (idMatch) {
      id = idMatch[1];
      rest = idMatch[2].trim();
    }
    seq++;

    let title = rest;
    let doneCriteria = '';
    const pipeIdx = rest.indexOf('|');
    if (pipeIdx !== -1) {
      title = rest.slice(0, pipeIdx).trim();
      doneCriteria = rest
        .slice(pipeIdx + 1)
        .trim()
        .replace(/^(완료\s*기준|done\s*criteria)\s*[:：]\s*/i, '')
        .trim();
    }

    const prev = prevById.get(id);
    const status: TaskItem['status'] = completed
      ? 'passed'
      : prev && prev.status !== 'passed'
        ? prev.status
        : 'pending';

    items.push({
      id,
      title,
      doneCriteria,
      completed,
      status,
    });
  }

  return items;
}

export function setTaskCompletedInMarkdown(
  markdown: string,
  taskId: string,
  completed: boolean
): string {
  const mark = completed ? 'x' : ' ';
  const lines = markdown.split(/\r?\n/);
  let seq = 1;

  const updated = lines.map((line) => {
    const m = CHECKBOX_RE.exec(line);
    if (!m) return line;
    const rest = m[2].trim();
    const idMatch = ID_PREFIX_RE.exec(rest);
    const currentId = idMatch ? idMatch[1] : `T${seq}`;
    seq++;
    if (currentId !== taskId) return line;
    return line.replace(/-\s*\[[ xX]\]/, `- [${mark}]`);
  });

  return updated.join('\n');
}

export function formatTasksMarkdown(tasks: TaskItem[]): string {
  const lines = ['# Tasks', ''];
  for (const t of tasks) {
    const mark = t.completed ? 'x' : ' ';
    const criteria = t.doneCriteria ? ` | 완료기준: ${t.doneCriteria}` : '';
    lines.push(`- [${mark}] [${t.id}] ${t.title}${criteria}`);
  }
  return lines.join('\n') + '\n';
}
