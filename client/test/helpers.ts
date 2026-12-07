import { vi } from "vitest";
import type { BookRow, ChapterCreated, ChapterListItem, SeriesRow, SeriesTree } from "../src/api/types";

export type Call = { method: string; path: string; headers: Headers; body: unknown };

type Reply = { status: number; body: unknown; headers?: Record<string, string> } | "network";
type Handler = {
  method: string;
  path: string | RegExp;
  reply: Reply | ((call: Call, n: number) => Reply | Promise<Reply>);
};

export function mockApi(handlers: Handler[]) {
  const calls: Call[] = [];
  const allCalls: Call[] = [];
  const partsCalls: Call[] = [];
  const admittedLists = new Map<string,string[]>();
  const routes = handlers.map((handler) => ({ ...handler, matches: 0 }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      path,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    allCalls.push(call);
    const partsPath = /^\/api\/books\/([^/]+)\/binder-groups$/.exec(call.path);
    if(partsPath)partsCalls.push(call);

    const route = routes.find((candidate) => candidate.method === call.method
      && (typeof candidate.path === "string" ? candidate.path === path : path.search(candidate.path) !== -1));
    if (!route && call.method==="GET" && partsPath && admittedLists.has(partsPath[1])) {
      // Inherited request assertions retain their original non-Parts ledger.
      // Every additive request is separately recorded in partsCalls and allCalls.
      return new Response(JSON.stringify({book_id:partsPath[1],chapter_ids:admittedLists.get(partsPath[1]),token:"0".repeat(64),parts:[]}),
        {status:200,headers:{"Content-Type":"application/json"}});
    }
    calls.push(call);
    if (!route) throw new Error(`unmatched request: ${call.method} ${path}`);
    const n = route.matches++;
    const reply = typeof route.reply === "function" ? await route.reply(call, n) : route.reply;
    if (reply === "network") throw new TypeError("Failed to fetch");
    const listPath = /^\/api\/books\/([^/]+)\/chapters\?view=revision-episodes$/.exec(call.path);
    if(call.method==="GET"&&listPath&&reply.status===200&&reply.body&&typeof reply.body==="object"&&"chapters" in reply.body&&Array.isArray(reply.body.chapters))
      admittedLists.set(listPath[1],reply.body.chapters.map((row:ChapterListItem)=>row.id));
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json", ...reply.headers },
    });
  }));
  return { calls, allCalls, partsCalls };
}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

export const seriesA: SeriesRow = {
  id: "ser_00000000000a", owner_id: "usr_alice", title: "Ashfall", genre_rubric_id: null, foundation: {},
};
export const seriesB: SeriesRow = { ...seriesA, id: "ser_00000000000b", title: "The Third Bell" };
export const bookA: BookRow = {
  id: "bk_00000000000a", series_id: seriesA.id, title: "Ashfall", ordinal: 1,
  label: null, status: "drafting", author_id: "usr_alice", language: "English",
};
export const bookC: BookRow = { ...bookA, id: "bk_00000000000c", title: "Ashfall Two", ordinal: 2 };
export const treeA: SeriesTree = { series: seriesA, books: [bookA] };
export const createdChapter: ChapterCreated = {
  chapter: { id: "ch_00000000000a", book_id: bookA.id, order_key: "0000001000" },
  version: {
    id: "ver_00000000000a", chapter_id: "ch_00000000000a", version_no: 1, source: "draft_edit",
    text_hash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    hints_hash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    parent_version: null, l_seq: 1,
  },
};
export const chapterA: ChapterListItem = {
  ...createdChapter.chapter, title: null, word_count: 0,
  version_id: createdChapter.version.id, active_version_id: null,
};

export const seriesPath = "/api/series";
export const legacyChaptersPath = `/api/books/${bookA.id}/chapters`;
export const chaptersPath = legacyChaptersPath+"?view=revision-episodes";
export const internalError = {
  status: 500, body: { error: { code: "internal", message: "Internal error", details: null } },
};

/** Upgrade only inherited, intentionally legacy-shaped Binder fixtures. New
 * endpoint tests use mockApi directly and therefore exercise strict decoding. */
export function revisionFixture(body:unknown):unknown {
  if(!body||typeof body!=="object"||!("chapters" in body)||!Array.isArray(body.chapters))return body;
  return {...body,chapters:body.chapters.map((row:ChapterListItem&{revision_token?:string|null})=>{
    if(!row||typeof row!=="object"||"revision_token" in row)return row;
    const sync=row.sync??(row.active_version_id===null?{state:"draft_only",same:false}:row.active_version_id===row.version_id?{state:"in_book",same:true}:{state:"edited",same:false});
    return {...row,sync,revision_token:sync.state==="being_revised"?"00000000-0000-4000-8000-"+row.id.slice(3):null};
  })};
}
export function mockBinderApi(handlers:Handler[]){
  return mockApi(handlers.map(handler=>{
    if(handler.method!=="GET"||typeof handler.path!=="string"||!handler.path.endsWith("?view=revision-episodes"))return handler;
    const original=handler.reply;
    return {...handler,reply:async(call:Call,n:number)=>{
      const result=typeof original==="function"?await original(call,n):original;
      return result==="network"||result.status!==200?result:{...result,body:revisionFixture(result.body)};
    }};
  }));
}
