import "./binder.css";
import "../styles/binder-sync.css";
import "./sync-layout.css";
import "../styles/binder-menu.css";
import "../styles/binder-menu-motion.css";
import "../styles/binder-pullback-check.css";
import "../styles/binder-range.css";
import "../styles/binder-parts.css";
import { ChapterRangeContext, useChapterRange } from "./chapterRange";
import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import type { SeriesTree } from "../api/types";
import { BookGroup, PullBackContext, usePullBackController, type ToolbarPullBackPort } from "./BookGroup";

export function Binder({ tree, openChapterId = null, locked = false, isLocked, visible = true, onOpenChapter, onChapterPullBackLanded = () => {}, onConfirmedPullBack, onChapterRevisionEnded = () => {}, refreshToken = 0, portRef, includeOpenChapterTitle = false }: {
  portRef?: MutableRefObject<ToolbarPullBackPort | null>;
  tree: SeriesTree; openChapterId?: string | null; locked?: boolean; isLocked?: () => boolean; visible?: boolean;
  onOpenChapter?: (chapterId: string, title?: string) => void; includeOpenChapterTitle?: boolean; onChapterPullBackLanded?: (chapterId: string) => void; onConfirmedPullBack?: (seriesId:string,attempt:object)=>void; onChapterRevisionEnded?: (chapterId:string)=>void; refreshToken?: number;
}) {
  const refreshers = useRef(new Set<() => void>()).current;
  const pullBack = usePullBackController();
  const chapterRange = useChapterRange(tree.series.id, tree.series.owner_id, visible);
  const port = pullBack.port;
  useLayoutEffect(() => {
    if (!portRef) return;
    portRef.current = port;
    return () => { if (portRef.current === port) portRef.current = null; };
  }, [port,portRef]);
  useLayoutEffect(() => { if (!visible) pullBack.disposeMenu(); }, [visible, pullBack.disposeMenu]);

  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === "visible") refreshers.forEach((refresh) => refresh());
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [refreshers]);

  return (
    <div className="ax-binder" data-surface="binder">
      <p className="ax-binder-title" data-part="series-title">{tree.series.title}</p>
      <ul className="ax-binder-books" data-part="books">
        <PullBackContext.Provider value={pullBack}>
          <ChapterRangeContext.Provider value={chapterRange}>
          {tree.books.map((book, index) => (
            <BookGroup key={JSON.stringify([tree.series.id,tree.series.owner_id,book.id])} book={book} seriesId={tree.series.id} ownerId={tree.series.owner_id} visible={visible} initiallyExpanded={index === 0} refreshers={refreshers}
              openChapterId={openChapterId} locked={locked} isLocked={isLocked} onOpenChapter={onOpenChapter} includeOpenChapterTitle={includeOpenChapterTitle} onChapterPullBackLanded={onChapterPullBackLanded} onConfirmedPullBack={onConfirmedPullBack} onChapterRevisionEnded={onChapterRevisionEnded} refreshToken={refreshToken} />
          ))}
          </ChapterRangeContext.Provider>
        </PullBackContext.Provider>
      </ul>
    </div>
  );
}
