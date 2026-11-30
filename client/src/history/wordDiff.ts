import type { WordToken } from "./wordTokens";

export const MAX_DIFF_EDITS = 3000;
export const MAX_DIFF_WORK = 40000000;
export type ChangeKind = "removed" | "added" | "replaced";
export type WordChange = { aStart: number; aEnd: number; bStart: number; bEnd: number; kind: ChangeKind };
export type WordDiffResult = { status: "ok"; changes: WordChange[] } | { status: "too_large" };
type Op = "equal" | "delete" | "insert";

function change(aStart: number, aEnd: number, bStart: number, bEnd: number): WordChange {
  return { aStart, aEnd, bStart, bEnd, kind: bStart === bEnd ? "removed" : aStart === aEnd ? "added" : "replaced" };
}

export function diffWordTokens(a: readonly WordToken[], b: readonly WordToken[]): WordDiffResult {
  const n = a.length, m = b.length, min = Math.min(n, m);
  let p = 0, s = 0;
  while (p < min && a[p].text === b[p].text) p++;
  while (s < min - p && a[n - 1 - s].text === b[m - 1 - s].text) s++;
  const N = n - p - s, M = m - p - s;
  if (N === 0 && M === 0) return { status: "ok", changes: [] };
  // D26 Option B: the edit cap also applies to the empty-middle shortcuts.
  if (Math.abs(N - M) > MAX_DIFF_EDITS) return { status: "too_large" };
  if (N === 0 || M === 0) return { status: "ok", changes: [change(p, p + N, p, p + M)] };

  const off = MAX_DIFF_EDITS + 1;
  const v = new Int32Array(2 * MAX_DIFF_EDITS + 3);
  const trace: Int32Array[] = [];
  let work = 0, dFound = -1;
  search: for (let d = 0; d <= MAX_DIFF_EDITS; d++) {
    trace[d] = v.slice(off - d - 1, off + d + 2);
    for (let k = -d; k <= d; k += 2) {
      if (++work > MAX_DIFF_WORK) return { status: "too_large" };
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])
        ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M) {
        if (++work > MAX_DIFF_WORK) return { status: "too_large" };
        if (a[p + x].text !== b[p + y].text) break;
        x++; y++;
      }
      v[off + k] = x;
      if (x >= N && y >= M) { dFound = d; break search; }
    }
  }
  if (dFound < 0) return { status: "too_large" };

  let x = N, y = M;
  const ops: Op[] = [];
  for (let d = dFound; d >= 0; d--) {
    const snapshot = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && snapshot[k - 1 + d + 1] < snapshot[k + 1 + d + 1])
      ? k + 1 : k - 1;
    const prevX = snapshot[prevK + d + 1], prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push("equal"); x--; y--; }
    if (d > 0) ops.push(x === prevX ? "insert" : "delete");
    x = prevX; y = prevY;
  }
  ops.reverse();
  const changes: WordChange[] = [];
  let aPos = p, bPos = p;
  let start: { a: number; b: number } | null = null;
  for (const op of ops) {
    if (op === "equal") {
      if (start) { changes.push(change(start.a, aPos, start.b, bPos)); start = null; }
      aPos++; bPos++;
    } else {
      if (!start) start = { a: aPos, b: bPos };
      if (op === "delete") aPos++;
      else bPos++;
    }
  }
  if (start) changes.push(change(start.a, aPos, start.b, bPos));
  return { status: "ok", changes };
}
