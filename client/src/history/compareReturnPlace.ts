import { copy } from "../copy";

export type ReturnPlace =
  | { kind: "named"; title: string; paragraph: number }
  | { kind: "unknown" };

export function compareReturnPlace(title: unknown, paragraph: unknown): ReturnPlace {
  const name = typeof title === "string" ? title.trim() : "";
  return name && typeof paragraph === "number" && Number.isSafeInteger(paragraph) && paragraph > 0
    ? { kind: "named", title: name, paragraph }
    : { kind: "unknown" };
}

export function compareReturnCaption(place: ReturnPlace): {
  full: string;
  compact: { action: string; chapter: string } | null;
} {
  return place.kind === "named"
    ? { full: copy["compare.returnNamed"](place.title, place.paragraph),
        compact: { action: copy["compare.returnCompact"], chapter: place.title } }
    : { full: copy["compare.returnUnknown"], compact: null };
}

/** The measured width is for the entire rendered sentence, not summed glyph widths. */
export function fitCompareReturnTitle(
  place: Extract<ReturnPlace, { kind: "named" }>, full: string,
  budget: number, measure: (value: string) => number,
): string {
  if (!Number.isFinite(budget) || budget <= 0 || typeof Intl.Segmenter !== "function") return full;
  const width = measure(full);
  if (!Number.isFinite(width) || width <= budget) return full;
  const clusters = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(place.title), part => part.segment);
  for (let k = clusters.length - 1; k >= 2; k--) {
    const title = clusters.slice(0, Math.ceil(k / 2)).join("") + "…" + clusters.slice(-Math.floor(k / 2)).join("");
    const candidate = copy["compare.returnNamed"](title, place.paragraph);
    const measured = measure(candidate);
    if (!Number.isFinite(measured)) return full;
    if (measured <= budget) return candidate;
  }
  return full;
}
