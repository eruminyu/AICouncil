// Pure-TypeScript unified diff generator for non-Git local document folders

interface DiffOp {
  type: 'equal' | 'add' | 'del';
  line: string;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function computeLineOps(oldLines: string[], newLines: string[]): DiffOp[] {
  const n = oldLines.length;
  const m = newLines.length;

  // Guard against huge files: fall back to simple replace summary
  if (n * m > 2_000_000) {
    const ops: DiffOp[] = [];
    for (const l of oldLines) ops.push({ type: 'del', line: l });
    for (const l of newLines) ops.push({ type: 'add', line: l });
    return ops;
  }

  // Trim common prefix and suffix for speed
  let start = 0;
  while (start < n && start < m && oldLines[start] === newLines[start]) {
    start++;
  }
  let endOld = n - 1;
  let endNew = m - 1;
  while (endOld >= start && endNew >= start && oldLines[endOld] === newLines[endNew]) {
    endOld--;
    endNew--;
  }

  const midOld = oldLines.slice(start, endOld + 1);
  const midNew = newLines.slice(start, endNew + 1);
  const aLen = midOld.length;
  const bLen = midNew.length;

  // DP LCS table
  const dp: Uint32Array[] = Array.from({ length: aLen + 1 }, () => new Uint32Array(bLen + 1));
  for (let i = aLen - 1; i >= 0; i--) {
    for (let j = bLen - 1; j >= 0; j--) {
      if (midOld[i] === midNew[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < start; i++) ops.push({ type: 'equal', line: oldLines[i] });

  let i = 0;
  let j = 0;
  while (i < aLen && j < bLen) {
    if (midOld[i] === midNew[j]) {
      ops.push({ type: 'equal', line: midOld[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', line: midOld[i] });
      i++;
    } else {
      ops.push({ type: 'add', line: midNew[j] });
      j++;
    }
  }
  while (i < aLen) {
    ops.push({ type: 'del', line: midOld[i++] });
  }
  while (j < bLen) {
    ops.push({ type: 'add', line: midNew[j++] });
  }

  for (let k = endOld + 1; k < n; k++) ops.push({ type: 'equal', line: oldLines[k] });
  return ops;
}

export function createUnifiedDiff(
  relPath: string,
  oldContent: string | null,
  newContent: string | null,
  contextLines = 3
): { diff: string; additions: number; deletions: number } {
  const oldLines = oldContent === null ? [] : splitLines(oldContent);
  const newLines = newContent === null ? [] : splitLines(newContent);
  const ops = computeLineOps(oldLines, newLines);

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === 'add') additions++;
    else if (op.type === 'del') deletions++;
  }

  if (additions === 0 && deletions === 0) {
    return { diff: '', additions: 0, deletions: 0 };
  }

  // Group into hunks with context
  const changeIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.type !== 'equal') changeIndices.push(idx);
  });

  const ranges: Array<[number, number]> = [];
  for (const idx of changeIndices) {
    const lo = Math.max(0, idx - contextLines);
    const hi = Math.min(ops.length - 1, idx + contextLines);
    if (ranges.length === 0 || lo > ranges[ranges.length - 1][1] + 1) {
      ranges.push([lo, hi]);
    } else {
      ranges[ranges.length - 1][1] = Math.max(ranges[ranges.length - 1][1], hi);
    }
  }

  const headerOld = oldContent === null ? '/dev/null' : `a/${relPath}`;
  const headerNew = newContent === null ? '/dev/null' : `b/${relPath}`;
  const out: string[] = [
    `diff --git a/${relPath} b/${relPath}`,
    `--- ${headerOld}`,
    `+++ ${headerNew}`,
  ];

  // Track line numbers up to each range
  for (const [lo, hi] of ranges) {
    let oldStart = 1;
    let newStart = 1;
    for (let k = 0; k < lo; k++) {
      if (ops[k].type !== 'add') oldStart++;
      if (ops[k].type !== 'del') newStart++;
    }
    let oldCount = 0;
    let newCount = 0;
    const hunkBody: string[] = [];
    for (let k = lo; k <= hi; k++) {
      const op = ops[k];
      if (op.type === 'equal') {
        oldCount++;
        newCount++;
        hunkBody.push(` ${op.line}`);
      } else if (op.type === 'del') {
        oldCount++;
        hunkBody.push(`-${op.line}`);
      } else {
        newCount++;
        hunkBody.push(`+${op.line}`);
      }
    }
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    out.push(...hunkBody);
  }

  return { diff: out.join('\n'), additions, deletions };
}
