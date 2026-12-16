import { createContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getChapterRange, getBookScope, getPartCatalogue } from "../api/endpoints";
import { ApiError } from "../api/http";
import { validBookScope, validPartCatalogue } from "../api/validation";
import type { ChapterRange, BookScope } from "../api/types";

export type RangeState = null | {
  bookId: string; startId: string; endId: string; expectedIds: string[];
  phase: "editing" | "checking" | "confirmed" | "failed" | "changed";
  confirmed: ChapterRange | null;
};

export type BookState = null | {
  bookId: string; expectedIds: string[];
  phase: "editing" | "checking" | "confirmed" | "failed" | "changed";
  confirmed: BookScope | null;
};
import { resolvePartScope } from "./partScope";
export type PartState = null | {
  bookId: string; partId: string; name: string; expectedIds: string[];
  phase: "editing" | "checking" | "confirmed" | "failed" | "changed";
  confirmed: ChapterRange | null;
};
type Slot = null | {kind:"range"; value:NonNullable<RangeState>} | {kind:"book"; value:NonNullable<BookState>} | {kind:"part"; value:NonNullable<PartState>};

const canonical = (id: unknown, regex: RegExp): id is string =>
  typeof id === "string" && id.length === 15 && regex.test(id);
const chapterId = (id: unknown) => canonical(id, /^ch_[0-9a-f]{12}$/);
const bookIdValid = (id: unknown) => canonical(id, /^bk_[0-9a-f]{12}$/);
const validCatalogue = (ids: readonly string[]) =>
  Array.isArray(ids) && Array.from(ids).every(chapterId) && new Set(ids).size === ids.length;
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

function cloneBook(scope: BookScope): BookScope {
  return { scope: { books: [scope.scope.books[0]] }, chapter_ids: [...scope.chapter_ids] };
}

export function useChapterRange(seriesId: string, ownerId: string, visible: boolean) {
  const current = useRef<Slot>(null);
  const epoch = useRef(0);
  const lifetime = useRef({ mounted: false, visible, seriesId, ownerId });
  const [slot,setSlot] = useState<Slot>(null);

  useLayoutEffect(() => {
    lifetime.current = { mounted: true, visible, seriesId, ownerId };
    epoch.current++;
    current.current = null;
    setSlot(null);
    return () => {
      lifetime.current.mounted = false;
      current.current = null;
      epoch.current++;
    };
  }, [seriesId,ownerId,visible]);

  const methods = useMemo(() => {
    const live = () => lifetime.current.mounted && lifetime.current.visible;
    const publishSlot = (next: Slot) => {
      current.current = next;
      if (lifetime.current.mounted) setSlot(next);
    };
    const publish = (next: NonNullable<RangeState>) => publishSlot({kind:"range", value:next});
    const publishBook = (next: NonNullable<BookState>) => publishSlot({kind:"book", value:next});
    const currentRange = () => current.current?.kind === "range" ? current.current.value : null;
    const currentBook = () => current.current?.kind === "book" ? current.current.value : null;
    const currentPart = () => current.current?.kind === "part" ? current.current.value : null;
    const publishPart = (next: NonNullable<PartState>) => publishSlot({kind:"part",value:next});
    const changedPart = (old: NonNullable<PartState>) => {
      epoch.current++;
      publishPart({...old,phase:"changed",confirmed:null});
    };
    const changedBook = (old: NonNullable<BookState>) => {
      epoch.current++;
      publishBook({...old, phase:"changed", confirmed:null});
    };
    const changed = (old: NonNullable<RangeState>) => {
      epoch.current++;
      publish({ ...old, phase: "changed", confirmed: null });
    };
    return {
      open(bookId: string, orderedIds: readonly string[], selectedId: string | null) {
        if (!live() || currentRange()?.bookId === bookId || !bookIdValid(bookId) ||
          !orderedIds.length || !validCatalogue(orderedIds)) return;
        const id = selectedId !== null && orderedIds.includes(selectedId) ? selectedId : orderedIds[0]!;
        epoch.current++;
        publish({ bookId, startId: id, endId: id, expectedIds: [id], phase: "editing", confirmed: null });
      },
      setEndpoint(bookId: string, which: "start" | "end", id: string, orderedIds: readonly string[]) {
        const old = currentRange();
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
        const old = currentRange();
        if (!live() || old?.bookId !== bookId || (old.phase !== "editing" && old.phase !== "failed")) return;
        const ids = candidate(orderedIds,old.startId,old.endId);
        if (!ids || !equal(ids,old.expectedIds)) { changed(old); return; }
        const attempt = ++epoch.current;
        const checking: NonNullable<RangeState> = { ...old, expectedIds: [...ids], phase: "checking", confirmed: null };
        publish(checking);
        const admitted = () => live() && epoch.current === attempt &&
          currentRange()?.bookId === bookId && currentRange()?.phase === "checking";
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
      openBook(bookId: string, orderedIds: readonly string[]) {
        if (!live() || currentBook()?.bookId === bookId || !bookIdValid(bookId) || !validCatalogue(orderedIds)) return;
        epoch.current++;
        publishBook({bookId, expectedIds:[...orderedIds], phase:"editing", confirmed:null});
      },
      async confirmBook(bookId: string, orderedIds: readonly string[]) {
        const old = currentBook();
        if (!live() || old?.bookId !== bookId || (old.phase !== "editing" && old.phase !== "failed")) return;
        if (!validCatalogue(orderedIds) || !equal(orderedIds,old.expectedIds)) { changedBook(old); return; }
        const ids = [...orderedIds];
        const attempt = ++epoch.current;
        const checking: NonNullable<BookState> = {...old, expectedIds:ids, phase:"checking", confirmed:null};
        publishBook(checking);
        const admitted = () => live() && epoch.current === attempt &&
          currentBook()?.bookId === bookId && currentBook()?.phase === "checking";
        try {
          const response = await getBookScope(bookId);
          if (!admitted()) return;
          if (!validBookScope(response,bookId)) throw new ApiError(200,"unreadable");
          if (!equal(response.chapter_ids,ids)) { changedBook(checking); return; }
          publishBook({...checking, phase:"confirmed", confirmed:cloneBook(response)});
        } catch (error) {
          if (!admitted()) return;
          if (error instanceof ApiError && error.status === 404 && error.code === "not_found" &&
              error.details === null && error.message === "Book not found") changedBook(checking);
          else publishBook({...checking, phase:"failed", confirmed:null});
        }
      },
      openPart(bookId: string, partId: string, ids: readonly string[], catalogue: unknown) {
        if (!live()) return;
        const old=currentPart();
        if (old?.bookId === bookId && old.partId === partId && old.phase !== "changed") return;
        const next=resolvePartScope(bookId,ids,catalogue,partId);
        if (!next) return;
        epoch.current++;
        publishPart({bookId,partId,name:next.name,expectedIds:next.range.chapter_ids,phase:"editing",confirmed:null});
      },
      async confirmPart(bookId: string, ids: readonly string[], catalogue: unknown) {
        const old=currentPart();
        if (!live() || old?.bookId !== bookId || (old.phase !== "editing" && old.phase !== "failed")) return;
        const candidate=resolvePartScope(bookId,ids,catalogue,old.partId);
        if (!candidate || !equal(candidate.range.chapter_ids,old.expectedIds)) {changedPart(old);return;}
        const attempt=++epoch.current;
        const checking: NonNullable<PartState>={...old,phase:"checking",confirmed:null};
        publishPart(checking);
        const admitted=()=>live() && epoch.current === attempt &&
          currentPart()?.bookId === bookId && currentPart()?.partId === old.partId && currentPart()?.phase === "checking";
        try {
          const fresh=await getPartCatalogue(bookId);
          if (!admitted()) return;
          if (!validPartCatalogue(fresh,bookId)) throw new ApiError(200,"unreadable");
          const next=resolvePartScope(bookId,fresh.chapter_ids,fresh,old.partId);
          if (!next || !equal(next.range.chapter_ids,old.expectedIds)) {changedPart(currentPart()!);return;}
          publishPart({...checking,name:next.name,phase:"confirmed",confirmed:clone(next.range)});
        } catch(error) {
          if (!admitted()) return;
          const active=currentPart()!;
          if(error instanceof ApiError && error.status === 404 && error.code === "not_found" &&
             error.details === null && error.message === "Book not found") changedPart(active);
          else publishPart({...active,phase:"failed",confirmed:null});
        }
      },
      admitPartCatalogue(bookId:string, ids:readonly string[], catalogue:unknown) {
        const old=currentPart();
        if (!live() || old?.bookId !== bookId || old.phase === "changed") return;
        if (!validPartCatalogue(catalogue,bookId) || !equal(catalogue.chapter_ids,ids)) return;
        const part=resolvePartScope(bookId,ids,catalogue,old.partId);
        if (!part || !equal(part.range.chapter_ids,old.expectedIds)) changedPart(old);
        else if (part.name !== old.name) publishPart({...old,name:part.name});
      },
      admitList(bookId: string, orderedIds: readonly string[]) {
        if (!live()) return;
        const part=currentPart();
        if (part?.bookId === bookId && part.phase !== "changed") {
          const first=orderedIds.indexOf(part.expectedIds[0]!);
          if (!validCatalogue(orderedIds) || first < 0 ||
              !equal(orderedIds.slice(first,first+part.expectedIds.length),part.expectedIds)) changedPart(part);
          return;
        }
        const book = currentBook();
        if (book?.bookId === bookId && book.phase !== "changed") {
          if (!validCatalogue(orderedIds) || !equal(orderedIds,book.expectedIds)) changedBook(book);
          return;
        }
        const old = currentRange();
        if (old?.bookId !== bookId || old.phase === "changed") return;
        if (!equal(candidate(orderedIds,old.startId,old.endId),old.expectedIds)) changed(old);
      },
      hasBookScope(bookId: string): boolean {
        return live() && currentBook()?.bookId === bookId;
      },
      clear(bookId?: string) {
        if (bookId !== undefined && current.current?.value.bookId !== bookId) return;
        epoch.current++;
        publishSlot(null);
      },
      getConfirmed(): ChapterRange | null {
        const old = currentRange();
        return live() && old?.phase === "confirmed" && old.confirmed ? clone(old.confirmed) : null;
      },
      getConfirmedScope(): ChapterRange | BookScope | null {
        if (!live()) return null;
        const active = current.current;
        if (!active || active.value.phase !== "confirmed") return null;
        if (active.kind === "range" || active.kind === "part") return active.value.confirmed ? clone(active.value.confirmed) : null;
        return active.value.confirmed ? cloneBook(active.value.confirmed) : null;
      },
    };
  }, []);
  const scopeVisible = visible && lifetime.current.seriesId === seriesId && lifetime.current.ownerId === ownerId;
  return {
    state: scopeVisible && slot?.kind === "range" ? slot.value : null,
    bookState: scopeVisible && slot?.kind === "book" ? slot.value : null,
    partState: scopeVisible && slot?.kind === "part" ? slot.value : null,
    scopeVisible: visible,
    ...methods,
  };
}
export const ChapterRangeContext = createContext<ReturnType<typeof useChapterRange> | null>(null);
