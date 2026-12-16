import { ApiError, request } from "../api/http";
export type CaptureIntent = { id: string; content: string };
export type Scrap = { id: string; content: string; created_at: string; source: "capture"; status: "inbox" };
export type ScrapPage = { items: Scrap[]; next_before: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/u;
const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$(?![\s\S])/u;
const exact = (r: unknown, keys: readonly string[]): r is Record<string, unknown> =>
  !!r && typeof r === "object" && !Array.isArray(r) && Object.keys(r).length === keys.length &&
  keys.every(k => Object.hasOwn(r,k));

export function validCapture(content: unknown): content is string {
  return typeof content === "string" && !!content.trim() && content.length <= 12288 &&
    !/[\u0000\r\ud800-\udfff]/u.test(content) && new TextEncoder().encode(content).length <= 12288;
}
function validScrap(v: unknown): v is Scrap {
  return exact(v,["id","content","created_at","source","status"]) &&
    typeof v.id === "string" && uuid.test(v.id) && validCapture(v.content) &&
    typeof v.created_at === "string" && iso.test(v.created_at) &&
    Number.isFinite(Date.parse(v.created_at)) && new Date(v.created_at).toISOString() === v.created_at &&
    v.source === "capture" && v.status === "inbox";
}
export function newestFirst(a: Scrap,b: Scrap) {
  if (a.created_at !== b.created_at) return a.created_at > b.created_at ? -1 : 1;
  return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}
export function parseScrapPage(v: unknown): ScrapPage {
  if (!exact(v,["items","next_before"]) || !Array.isArray(v.items) || v.items.length > 30 ||
      !v.items.every(validScrap)) throw new ApiError(200,"unreadable");
  const items = v.items as Scrap[];
  if (new Set(items.map(x => x.id)).size !== items.length ||
    items.some((x,i) => i > 0 && newestFirst(items[i-1]!,x) >= 0) ||
    !(v.next_before === null || (items.length === 30 && v.next_before === items[29]?.id))) {
    throw new ApiError(200,"unreadable");
  }
  return {items,next_before:v.next_before as string|null};
}
const path = (series: string) => `/series/${encodeURIComponent(series)}/scraps`;
export async function fetchScraps(series: string, before: string|null, signal: AbortSignal) {
  return parseScrapPage(await request<unknown>("GET",path(series)+(before ? "?before="+encodeURIComponent(before) : ""),
    undefined,200,signal));
}
export async function postCapture(series: string, capture: CaptureIntent, signal: AbortSignal): Promise<Scrap> {
  const v = await request<unknown>("POST",path(series),{request_id:capture.id,content:capture.content},[200,201],signal);
  if (!validScrap(v) || v.id !== capture.id || v.content !== capture.content) throw new ApiError(200,"unreadable");
  return v;
}
