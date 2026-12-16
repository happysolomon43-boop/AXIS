type Key = "binder.menuReason.current" | "binder.menuReason.draft" | "binder.menuReason.pending";
type MenuReasons = { open: Key | null; pullBack: Key | null; end: Key | null };

// Presentation only. ChapterRow's existing command guards remain authoritative.
export function chapterMenuReasons({ live, current, locked, pending, canPullBack, canEnd }: {
  live: boolean;
  current: boolean;
  locked: boolean;
  pending: boolean;
  canPullBack: boolean;
  canEnd: boolean;
}): MenuReasons {
  if (!live) return { open: null, pullBack: null, end: null };
  const draft = locked ? "binder.menuReason.draft" : null;
  const write = pending ? "binder.menuReason.pending" : draft;
  return {
    open: current ? "binder.menuReason.current" : draft,
    pullBack: canPullBack ? write : null,
    end: canEnd ? write : null,
  };
}
