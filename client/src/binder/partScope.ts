import type {ChapterRange} from "../api/types";
import {validPartCatalogue} from "../api/validation";

export function resolvePartScope(bookId: string, orderedIds: readonly string[], catalogue: unknown, partId: string):
  {name: string; range: ChapterRange} | null {
  if (!validPartCatalogue(catalogue, bookId) || !Array.isArray(orderedIds) ||
      catalogue.chapter_ids.length !== orderedIds.length ||
      !catalogue.chapter_ids.every((id,i)=>id === orderedIds[i])) return null;
  const part=catalogue.parts.find(p=>p.id === partId);
  if (!part) return null;
  const i=catalogue.chapter_ids.indexOf(part.first_chapter_id);
  const j=catalogue.chapter_ids.indexOf(part.last_chapter_id);
  return {name:part.name,range:{
    scope:{books:[bookId],chapters:{from:part.first_chapter_id,to:part.last_chapter_id}},
    chapter_ids:catalogue.chapter_ids.slice(i,j+1),
  }};
}
