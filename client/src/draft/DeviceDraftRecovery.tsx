import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { deviceDraftBody, sameDeviceRecord, type DeviceDraftRecord, type DeviceDraftScope } from "./deviceDraftRecord";
import { deviceDraftStore } from "./deviceDraftStore";
import "./device-draft.css";

type ReadState = { records: DeviceDraftRecord[]; failure: boolean };
const initial: ReadState = { records: [], failure: false };
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function CopyDeviceText({ text, live = false }: { text: string; live?: boolean }) {
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState(false);
  const attempt = useRef(0);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    attempt.current++;
    setManual(false); setCopied(false);
    return () => { attempt.current++; };
  }, [text]);
  useLayoutEffect(() => { if (manual) { area.current?.focus(); area.current?.select(); } }, [manual]);
  async function copy() {
    const number = ++attempt.current;
    setCopied(false);
    try {
      await navigator.clipboard.writeText(text);
      if (number === attempt.current) { setManual(false); setCopied(true); }
    } catch {
      if (number === attempt.current) setManual(true);
    }
  }
  return <>
    <button type="button" className="ax-button ax-button--quiet" onClick={() => void copy()}>
      {live ? "Copy chapter" : "Copy device text"}
    </button>
    {copied && <span role="status">Copied.</span>}
    {manual && <>
      <p>Select and copy the text.</p>
      <textarea ref={area} readOnly value={text} aria-label={live ? "Copy chapter text" : "Copy device text manually"} />
    </>}
  </>;
}

export function DeviceDraftRisk({ kept, text, descriptionId }: { kept: boolean; text: string; descriptionId?: string }) {
  return <div className="ax-device-draft-risk" data-part="device-draft-risk" data-kept={kept}>
    <p data-part="device-draft-risk-note" role={kept ? "status" : "alert"} aria-describedby={descriptionId}>
      <span className="ax-device-draft-dot" aria-hidden="true" />
      <span className="ax-device-draft-risk__lead">Not saved</span> to Axis. {kept ? "A copy is kept in this browser." : "The latest text is only in this window."}
    </p>
    {!kept && <CopyDeviceText text={text} live />}
  </div>;
}

export function DeviceDraftRecovery({ scope, tick, owns, fallbackFocus }: {
  scope: DeviceDraftScope;
  tick: number;
  owns: (record: DeviceDraftRecord) => boolean;
  fallbackFocus: () => void;
}) {
  const id = useId();
  const door = useRef<HTMLButtonElement>(null);
  const choice = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const pendingFocus = useRef<"first" | "editor" | null>(null);
  const [data, setData] = useState<ReadState>(initial);
  const [refresh, setRefresh] = useState(0);
  const [shown, show] = useState(false);
  const [selected, select] = useState<DeviceDraftRecord | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  // The live episode is already in the editor. Do not surface routine
  // save-in-progress snapshots as recovery offers in that same mount.
  const visible = data.records.filter(record => !owns(record));
  const current = selected && visible.find(r => sameDeviceRecord(r, selected));
  const text = current ? deviceDraftBody(current.body)?.content : undefined;

  useEffect(() => {
    const number = ++generation.current;
    if (typeof indexedDB === "undefined") return;
    void deviceDraftStore.list(scope).then(result => {
      if (generation.current !== number) return;
      if (result.status === "ok") {
        setData({ records: result.value.records, failure: result.value.damaged });
        // Ignore asynchronous readback of a newer sequence for an open choice.
        select(prev => prev && result.value.records.some(r => sameDeviceRecord(r, prev)) ? prev : null);
      } else setData(previous => ({ records: previous.records, failure: true }));
    });
    return () => { generation.current++; };
  }, [scope, tick, refresh]);

  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    if (pendingFocus.current === "first" && choice.current) choice.current.focus();
    else fallbackFocus();
    pendingFocus.current = null;
  }, [data.records, fallbackFocus]);

  useLayoutEffect(() => { if (confirm) keep.current?.focus(); }, [confirm]);

  function refreshCopies() { setRefresh(value => value + 1); }
  function close() { show(false); select(null); setConfirm(false); setRemoveError(false); door.current?.focus(); }
  async function deleteSelected() {
    if (!current || owns(current) || removing) return;
    setRemoving(true); setRemoveError(false);
    try {
      const row = current;
      const root = door.current;
      const result = await deviceDraftStore.eraseExact(row);
      if (!root?.isConnected) return;
      if (result.status !== "ok" || !result.value) {
        setRemoveError(true);
        refreshCopies();
        return;
      }
      const left = data.records.filter(r => !sameDeviceRecord(row, r));
      const hasOther = left.some(r => !owns(r));
      pendingFocus.current = hasOther ? "first" : "editor";
      setData({ ...data, records: left });
      if (!hasOther) show(false);
      select(null); setConfirm(false);
      refreshCopies();
    } finally {
      if (door.current?.isConnected) setRemoving(false);
    }
  }

  if (visible.length === 0 && !data.failure) return null;
  return <div className="ax-device-draft">
    {visible.length > 0 && <button ref={door} type="button" className="ax-button ax-button--quiet"
      aria-expanded={shown} aria-controls={id} onClick={() => shown ? close() : (show(true), refreshCopies())}>
      Recover a device copy
    </button>}
    {data.failure && <div><p role="status">Couldn’t check copies in this browser.</p>
      <button type="button" className="ax-button ax-button--quiet" onClick={refreshCopies}>Check again</button>
    </div>}
    <section id={id} hidden={!shown} aria-labelledby={id + "-title"} onKeyDown={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault(); event.stopPropagation(); close();
    }}>
      <h3 id={id + "-title"}>Copies in this browser</h3>
      <ul>{visible.map((record, i) =>
        <li key={record.episode}>
          <button type="button" ref={i === 0 ? choice : undefined} className="ax-button ax-button--quiet"
            aria-pressed={!!current && sameDeviceRecord(record, current)} onClick={() => {
              select(record); setConfirm(false); setRemoveError(false);
            }}><time dateTime={new Date(record.keptAt).toISOString()}>{date.format(record.keptAt)}</time> · Copy {i + 1}</button>
        </li>)}</ul>
      {current && text !== undefined && <>
        <label htmlFor={id + "-text"}>Device copy text</label>
        <textarea id={id + "-text"} value={text} readOnly />
        <div className="ax-device-draft-actions">
          <CopyDeviceText text={text} />
          {!owns(current) && !confirm && <button ref={remove} type="button" className="ax-button ax-button--quiet" onClick={() => setConfirm(true)}>Remove this copy</button>}
        </div>
        {!owns(current) && confirm && <div>
          <p>Remove this copy from this browser? This does not change your Draft.</p>
          <div className="ax-device-draft-actions">
            <button type="button" className="ax-button ax-button--quiet" disabled={removing} onClick={() => void deleteSelected()}>Remove copy</button>
            <button ref={keep} type="button" className="ax-button ax-button--quiet" disabled={removing} onClick={() => {
              setConfirm(false); requestAnimationFrame(() => remove.current?.focus());
            }}>Keep copy</button>
          </div>
        </div>}
        {removeError && <p role="status">Couldn’t remove this copy.</p>}
      </>}
    </section>
  </div>;
}
