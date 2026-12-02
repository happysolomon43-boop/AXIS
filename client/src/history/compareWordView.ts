import { tokenizeWords } from "./wordTokens";
import { diffWordTokens } from "./wordDiff";
import { segmentsForSide, type DiffSegment } from "./diffView";

export type DiffView = { state: "identical" | "spacing" | "too-large" | "failed" }
  | { state: "changes"; count: number; a: DiffSegment[]; b: DiffSegment[] };

export function deriveWordView(bodyA: string, bodyB: string): DiffView {
  if (bodyA === bodyB) return { state: "identical" };
  try {
    const a = tokenizeWords(bodyA), b = tokenizeWords(bodyB);
    const diff = diffWordTokens(a, b);
    if (diff.status === "too_large") return { state: "too-large" };
    if (diff.changes.length === 0) return { state: "spacing" };
    return { state: "changes", count: diff.changes.length,
      a: segmentsForSide(bodyA, a, diff.changes, "a"), b: segmentsForSide(bodyB, b, diff.changes, "b") };
  } catch {
    return { state: "failed" };
  }
}

