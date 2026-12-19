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
