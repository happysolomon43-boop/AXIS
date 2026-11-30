export function chooseComparePair(ids: readonly string[], selected: string): { a: string; b: string | null } | null {
  if (!ids.includes(selected)) return null;
  return { a: selected, b: ids.find(id => id !== selected) ?? null };
}

export const DRAFT_HEAD_CHOICE_ID = "draft-head" as const;

export function compareChoiceIds(ids: readonly string[], headEnabled: boolean): string[] {
  return headEnabled && ids.length > 0 ? [...ids, DRAFT_HEAD_CHOICE_ID] : [...ids];
}

export function chooseCompareHeadPair(ids: readonly string[], selected: string): { a: string; b: typeof DRAFT_HEAD_CHOICE_ID } | null {
  return ids.includes(selected) ? { a: selected, b: DRAFT_HEAD_CHOICE_ID } : null;
}
