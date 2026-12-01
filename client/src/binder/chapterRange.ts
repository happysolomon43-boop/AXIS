import { createContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getChapterRange } from "../api/endpoints";
import { ApiError } from "../api/http";
import type { ChapterRange } from "../api/types";

export type RangeState = null | {
  bookId: string; startId: string; endId: string; expectedIds: string[];
  phase: "editing" | "checking" | "confirmed" | "failed" | "changed";
  confirmed: ChapterRange | null;
};

const canonical = (id: unknown, regex: RegExp): id is string =>
  typeof id === "string" && id.length === 15 && regex.test(id);
const chapterId = (id: unknown) => canonical(id, /^ch_[0-9a-f]{12}$/);
const bookIdValid = (id: unknown) => canonical(id, /^bk_[0-9a-f]{12}$/);
const validCatalogue = (ids: readonly string[]) =>
  ids.every(chapterId) && new Set(ids).size === ids.length;
function candidate(ids: readonly string[], startId: string, endId: string): string[] | null {
  if (!validCatalogue(ids)) return null;
  const start = ids.indexOf(startId), end = ids.indexOf(endId);
  return start < 0 || end < 0 ? null : ids.slice(Math.min(start,end), Math.max(start,end)+1);
}
function equal(a: readonly string[] | null, b: readonly string[]): boolean {
  return a !== null && a.length === b.length && a.every((id,i) => id === b[i]);
}
function clone(range: ChapterRange): ChapterRange {
  return {
    scope: { books: [range.scope.books[0]], chapters: { ...range.scope.chapters } },
    chapter_ids: [...range.chapter_ids],
  };
}

export function useChapterRange(seriesId: string, ownerId: string, visible: boolean) {
  const current = useRef<RangeState>(null);
  const epoch = useRef(0);
  const lifetime = useRef({ mounted: false, visible, seriesId, ownerId });
  const [state,setState] = useState<RangeState>(null);

  useLayoutEffect(() => {
    lifetime.current = { mounted: true, visible, seriesId, ownerId };
    epoch.current++;
    current.current = null;
    setState(null);
    return () => {
      lifetime.current.mounted = false;
      current.current = null;
      epoch.current++;
    };
  }, [seriesId,ownerId,visible]);

  const methods = useMemo(() => {
    const live = () => lifetime.current.mounted && lifetime.current.visible;
    const publish = (next: RangeState) => {
      current.current = next;
      if (lifetime.current.mounted) setState(next);
    };
    const changed = (old: NonNullable<RangeState>) => {
      epoch.current++;
      publish({ ...old, phase: "changed", confirmed: null });
    };
    return {
      open(bookId: string, orderedIds: readonly string[], selectedId: string | null) {
        if (!live() || current.current?.bookId === bookId || !bookIdValid(bookId) ||
          !orderedIds.length || !validCatalogue(orderedIds)) return;
        const id = selectedId !== null && orderedIds.includes(selectedId) ? selectedId : orderedIds[0]!;
        epoch.current++;
        publish({ bookId, startId: id, endId: id, expectedIds: [id], phase: "editing", confirmed: null });
      },
      setEndpoint(bookId: string, which: "start" | "end", id: string, orderedIds: readonly string[]) {
        const old = current.current;
        if (!live() || old?.bookId !== bookId || old.phase === "changed" ||
          !chapterId(id) || !orderedIds.includes(id)) return;
        if (which === "start" ? old.startId === id : old.endId === id) return;
        const startId = which === "start" ? id : old.startId;
        const endId = which === "end" ? id : old.endId;
        const expectedIds = candidate(orderedIds,startId,endId);
        if (!expectedIds) { changed(old); return; }
        epoch.current++;
        publish({ bookId,startId,endId,expectedIds,phase:"editing",confirmed:null });
      },
      async confirm(bookId: string, orderedIds: readonly string[]) {
        const old = current.current;
        if (!live() || old?.bookId !== bookId || (old.phase !== "editing" && old.phase !== "failed")) return;
        const ids = candidate(orderedIds,old.startId,old.endId);
        if (!ids || !equal(ids,old.expectedIds)) { changed(old); return; }
        const attempt = ++epoch.current;
        const checking: NonNullable<RangeState> = { ...old, expectedIds: [...ids], phase: "checking", confirmed: null };
        publish(checking);
        const admitted = () => live() && epoch.current === attempt &&
          current.current?.bookId === bookId && current.current.phase === "checking";
        try {
          const response = await getChapterRange(bookId,old.startId,old.endId);
          if (!admitted()) return;
          if (!equal(response.chapter_ids,ids) || response.scope.books.length !== 1 ||
              response.scope.books[0] !== bookId || response.scope.chapters.from !== ids[0] ||
              response.scope.chapters.to !== ids[ids.length-1]) { changed(checking); return; }
          publish({ ...checking, phase: "confirmed", confirmed: clone(response) });
        } catch (error) {
          if (!admitted()) return;
          if (error instanceof ApiError && error.status === 404 && error.code === "not_found" &&
              error.details === null && (error.message === "Chapter not found" || error.message === "Book not found")) {
            changed(checking);
          } else publish({ ...checking, phase: "failed", confirmed: null });
        }
      },
      admitList(bookId: string, orderedIds: readonly string[]) {
        const old = current.current;
        if (!live() || old?.bookId !== bookId || old.phase === "changed") return;
        if (!equal(candidate(orderedIds,old.startId,old.endId),old.expectedIds)) changed(old);
      },
      clear(bookId?: string) {
        if (bookId !== undefined && current.current?.bookId !== bookId) return;
        epoch.current++;
        publish(null);
      },
      getConfirmed(): ChapterRange | null {
        const old = current.current;
        return live() && old?.phase === "confirmed" && old.confirmed ? clone(old.confirmed) : null;
      },
    };
  }, []);
  return {
    state: visible && lifetime.current.seriesId === seriesId && lifetime.current.ownerId === ownerId ? state : null,
    ...methods,
  };
}
export const ChapterRangeContext = createContext<ReturnType<typeof useChapterRange> | null>(null);
