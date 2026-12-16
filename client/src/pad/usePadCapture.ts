import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/http";
import {fetchScraps,newestFirst,postCapture,validCapture,type CaptureIntent,type Scrap} from "./transport";

function merge(old: Scrap[], incoming: Scrap[]) {
  const rows = new Map<string,Scrap>(old.map(r=>[r.id,r]));
  for (const r of incoming) rows.set(r.id,r);
  return [...rows.values()].sort(newestFirst);
}
function uncertain(error: unknown) {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500 || error.code === "unreadable");
}
export function usePadCapture(series: string, open: boolean) {
  const [content,setContent] = useState("");
  const [rows,setRows] = useState<Scrap[]>([]);
  const [cursor,setCursor] = useState<string|null>(null);
  const [listState,setListState] = useState<"unopened"|"loading"|"loaded"|"error">("unopened");
  const [writeState,setWriteState] = useState<"editing"|"sending"|"pending"|"saved"|"refused">("editing");
  const alive = useRef(true);
  const activeRead = useRef<AbortController|null>(null);
  const activeWrite = useRef<AbortController|null>(null);
  const first = useRef(false);
  const intent = useRef<CaptureIntent|null>(null);
  const retryCursor = useRef<string|null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      activeRead.current?.abort();
      activeWrite.current?.abort();
      activeRead.current = null;
      activeWrite.current = null;
    };
  }, []);

  const load = useCallback(async (before: string|null) => {
    if (activeRead.current) return;
    const operation = new AbortController();
    activeRead.current = operation;
    retryCursor.current = before;
    setListState("loading");
    try {
      const result = await fetchScraps(series,before,operation.signal);
      if (!alive.current || activeRead.current !== operation) return;
      setRows(old=>merge(old,result.items));
      setCursor(result.next_before);
      setListState("loaded");
    } catch {
      if (alive.current && activeRead.current === operation) setListState("error");
    } finally {
      if (activeRead.current === operation) activeRead.current = null;
    }
  }, [series]);
  useEffect(() => {
    if (open && (!first.current || (listState === "unopened" && activeRead.current === null))) {
      first.current = true;
      void load(null);
    }
  }, [load,open,listState]);

  const send = useCallback(async (attempt: CaptureIntent) => {
    if (activeWrite.current || intent.current !== attempt) return;
    const operation = new AbortController();
    activeWrite.current = operation;
    setWriteState("sending");
    try {
      const item = await postCapture(series,attempt,operation.signal);
      if (!alive.current || activeWrite.current !== operation) return;
      setRows(old=>merge(old,[item]));
      setContent(old=>old === attempt.content ? "" : old);
      intent.current = null;
      setWriteState("saved");
    } catch (error) {
      if (!alive.current || activeWrite.current !== operation) return;
      if (uncertain(error)) setWriteState("pending");
      else {
        intent.current = null;
        setWriteState("refused");
      }
    } finally {
      if (activeWrite.current === operation) activeWrite.current = null;
    }
  },[series]);

  const retry = useCallback(() => {
    if (intent.current && !activeWrite.current) void send(intent.current);
  },[send]);
  useEffect(() => {
    const online = () => { if (writeState === "pending") retry(); };
    const leave = (ev: BeforeUnloadEvent) => {
      if (!intent.current) return;
      ev.preventDefault();
      ev.returnValue = "";
    };
    window.addEventListener("online",online);
    if (writeState === "sending" || writeState === "pending") window.addEventListener("beforeunload",leave);
    return () => {
      window.removeEventListener("online",online);
      window.removeEventListener("beforeunload",leave);
    };
  },[retry,writeState]);

  function submit() {
    if (activeWrite.current || intent.current || !validCapture(content)) return;
    if (!globalThis.crypto?.randomUUID) { setWriteState("refused"); return; }
    const attempt = {id:globalThis.crypto.randomUUID(),content};
    intent.current = attempt;
    void send(attempt);
  }
  return { content, update(next: string) {
    if (intent.current) return;
    setContent(next); if (writeState !== "editing") setWriteState("editing");
  }, rows,cursor,listState,writeState,submit,retry,retryRead:()=>void load(retryCursor.current),
    more:()=>{if(cursor) void load(cursor);} };
}
