export type ReturnPlace =
  | { kind: "named"; title: string; paragraph: number }
  | { kind: "unknown" };

export function compareReturnPlace(title: unknown, paragraph: unknown): ReturnPlace {
  const name = typeof title === "string" ? title.trim() : "";
  return name && typeof paragraph === "number" && Number.isSafeInteger(paragraph) && paragraph > 0
    ? { kind: "named", title: name, paragraph }
    : { kind: "unknown" };
}
