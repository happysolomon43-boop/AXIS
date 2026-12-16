const reasonKeys = {
  range: {
    checking: "binder.range.confirmReason.checking",
    confirmed: "binder.range.confirmReason.confirmed",
  },
  book: {
    checking: "binder.bookScope.confirmReason.checking",
    confirmed: "binder.bookScope.confirmReason.confirmed",
  },
} as const;

export function getScopeConfirmReason(mode: string | null, phase: string | null | undefined) {
  if ((mode !== "range" && mode !== "book") || (phase !== "checking" && phase !== "confirmed")) return null;
  return reasonKeys[mode][phase];
}
