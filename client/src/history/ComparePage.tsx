import "../styles/compare.css";
import "../styles/compare-diff.css";
import "../styles/compare-head.css";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getCompareSource, type CompareSource } from "./compareSources";
import { compareChoiceIds, DRAFT_HEAD_CHOICE_ID } from "./comparePair";
import type { VersionSource } from "../api/validation";
import { formatVersionDate, sourceWord } from "./historyFormat";
import { copy } from "../copy";
import { deriveWordView, type DiffView } from "./compareWordView";
import { changePositionLabel, changesLabel, stepChange, type DiffSegment } from "./diffView";

export type CompareChoice = {
  id: string;
  chapter_id: string;
  version_no: number;
  source: VersionSource;
  at: string;
  l_seq: number;
};

type Props = {
  chapterId: string;
  versions: readonly CompareChoice[];
  a: string;
  b: string | null;
  timeZone?: string;
  headEnabled?: boolean;
};
type Pair = { a: string; b: string };
type Comparison = { state: "one"; a: string; b: null }
  | (Pair & ({ state: "loading" | "failed" } | { state: "ready"; sourceA: CompareSource; sourceB: CompareSource }));
type Side = "A" | "B";
type LabelledChoice = CompareChoice & { label: string };

function diffSummary(view: DiffView, headPair: boolean): string {
  switch (view.state) {
    case "changes": return changesLabel(view.count);
    case "identical": return copy[headPair ? "compare.headIdentical" : "compare.diffIdentical"];
    case "spacing": return copy["compare.diffSpacing"];
    case "too-large": return copy[headPair ? "compare.headTooLarge" : "compare.diffTooLarge"];
    case "failed": return copy["compare.diffFailed"];
  }
}

function VersionChip({ side, choice, source }: { side: Side; choice?: LabelledChoice; source?: CompareSource }) {
  const head = source?.kind === "draft-head" ? source : null;
  const label = head ? (head.revision === 0 ? `Draft head · v${head.base_version_no} (no separate draft)`
    : `Draft head · based on v${head.base_version_no} · revision ${head.revision}`) : choice!.label;
  return <div role="group" data-part="version-chip" data-side={side}
    data-version-id={head ? undefined : choice!.id} data-source-kind={head ? head.kind : undefined}
    data-base-version={head?.base_version} data-head-revision={head?.revision}
    className="ax-compare__chip" aria-label={`Side ${side}`}>
    <span className="ax-compare__key" aria-hidden="true">{side}</span>
    <span className="ax-compare__chip-label">{label}</span>
  </div>;
}

function TextPanel({ side, choice, source, headDescription, segments, currentChange }: { side: Side; choice?: LabelledChoice; source: CompareSource; headDescription: string; segments?: readonly DiffSegment[]; currentChange: number | null }) {
  const emptyId = useId();
  const content = source.content;
  const head = source.kind === "draft-head";
  const description = [head ? headDescription : "", content === "" ? emptyId : ""].filter(Boolean).join(" ");
  return <div className="ax-compare__panel" data-side={side}>
    <VersionChip side={side} choice={choice} source={source} />
    <div role="region" data-part="text" tabIndex={0} className="ax-compare__text ax-page"
      aria-label={`Text ${side}`} aria-describedby={description || undefined}>
      <div data-part="source" className="ax-compare__source">{segments ? segments.map(segment => {
        const text = content.slice(segment.start, segment.end);
        if (segment.kind === "plain") return text;
        const Tag = segment.kind === "removed" ? "del" : segment.kind === "added" ? "ins" : "mark";
        return <Tag key={segment.change} data-part="change-run" data-change={segment.change} data-kind={segment.kind}
          aria-current={segment.change === currentChange ? "true" : undefined}>{text}</Tag>;
      }) : content}</div>
    </div>
    {content === "" && <p id={emptyId} data-part="empty-note" className="ax-compare__empty">{head ? copy["compare.emptyHead"] : "Empty version"}</p>}
  </div>;
}

export function ComparePage({ chapterId, versions, a, b, timeZone, headEnabled = false }: Props) {
  const [pair, setPair] = useState<Comparison>(() => b === null ? { state: "one", a, b } : { state: "loading", a, b });
  const headPair = pair.a === DRAFT_HEAD_CHOICE_ID || pair.b === DRAFT_HEAD_CHOICE_ID;
  // Workers keep tokenization, diffing and segment generation off the UI thread.
  // Retain synchronous support for environments that do not provide workers.
  const synchronous = useMemo(() => pair.state === "ready" && typeof Worker === "undefined"
    ? deriveWordView(pair.sourceA.content, pair.sourceB.content) : null, [pair]);
  const [computed, setComputed] = useState<{ pair: Comparison; view: DiffView } | null>(null);
  const jobSequence = useRef(0);
  const view = pair.state === "ready" ? synchronous ?? (computed?.pair === pair ? computed.view : null) : null;
  const deriving = pair.state === "ready" && view === null;

  useEffect(() => {
    // Do not retain a prior pair's bodies while another pair is loading.
    setComputed(previous => previous?.pair === pair ? previous : null);
    if (pair.state !== "ready" || typeof Worker === "undefined") return;
    const job = ++jobSequence.current;
    let worker: Worker | undefined;
    let active = true;
    function finish(result: DiffView) {
      if (!active) return;
      active = false;
      worker?.terminate();
      setComputed({ pair, view: result });
    }
    try {
      worker = new Worker(new URL("./compareWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ job: number; view: DiffView }>) => {
        if (event.data?.job !== job || !event.data.view) { finish({ state: "failed" }); return; }
        finish(event.data.view);
      };
      worker.onerror = () => finish({ state: "failed" });
      worker.onmessageerror = () => finish({ state: "failed" });
      worker.postMessage({ job, bodyA: pair.sourceA.content, bodyB: pair.sourceB.content });
    } catch {
      finish({ state: "failed" });
    }
    return () => {
      if (active) { active = false; worker?.terminate(); }
    };
  }, [pair]);
  const root = useRef<HTMLElement>(null);
  const [navigation, setNavigation] = useState<{ view: DiffView | null; current: number | null }>(() => ({ view, current: null }));
  // Associate the selection with the derivation so a different view cannot expose an old index,
  // even during the commit that publishes a new pair.
  if (navigation.view !== view) setNavigation({ view, current: null });
  const currentChange = navigation.view === view ? navigation.current : null;
  const step = useCallback((direction: "next" | "previous") => {
    if (view?.state !== "changes") return;
    setNavigation(previous => ({
      view, current: stepChange(previous.view === view ? previous.current : null, view.count, direction),
    }));
  }, [view]);

  useLayoutEffect(() => {
    if (view?.state !== "changes" || currentChange === null) return;
    for (const side of ["A", "B"]) {
      const run = root.current?.querySelector<HTMLElement>(
        '[data-side="' + side + '"] [data-part="change-run"][data-change="' + currentChange + '"]');
      if (typeof run?.scrollIntoView === "function") run.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [view, currentChange]);

  // Bind the single listener at the ready commit, before a newly visible region can receive a key.
  useLayoutEffect(() => {
    if (view?.state !== "changes") return;
    function admitsTarget(target: EventTarget | null): boolean {
      if (target === document.body || target === document.documentElement) return true;
      if (!(target instanceof Node) || !root.current?.contains(target)) return false;
      const element = target instanceof Element ? target : target.parentElement;
      return !!element && !element.closest("select, input, textarea");
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.getModifierState("AltGraph") || !admitsTarget(event.target)) return;
      const origin = event.composedPath()[0];
      if (origin && !admitsTarget(origin)) return;
      const primary = event.key === "F7" && !event.altKey && !event.ctrlKey && !event.metaKey;
      const alternative = (event.code === "ArrowDown" || event.code === "ArrowUp") &&
        event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey);
      if (!primary && !alternative) return;
      event.preventDefault();
      step(primary ? (event.shiftKey ? "previous" : "next") : (event.code === "ArrowDown" ? "next" : "previous"));
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, step]);

  const heading = useRef<HTMLHeadingElement>(null);
  const retryFocus = useRef(false);
  const selectA = useId();
  const selectB = useId();
  const snapshotId = useId();
  const readId = useId();
  const coverageId = useId();
  const headDescription = [snapshotId, readId, coverageId].join(" ");

  useEffect(() => {
    if (pair.state !== "loading") return;
    const { a, b } = pair;
    let active = true;
    const controller = new AbortController();
    let sourceA: CompareSource | undefined;
    let sourceB: CompareSource | undefined;

    function settle(next: Comparison) {
      if (!active) return;
      active = false;
      if (next.state === "failed") controller.abort();
      sourceA = sourceB = undefined;
      // The loading object identifies this attempt even through a retry of the same IDs.
      setPair(current => current === pair ? next : current);
    }

    function admit(side: Side, source: CompareSource) {
      if (!active) return;
      const expected = side === "A" ? a : b;
      if (source.id !== expected || source.kind !== (expected === DRAFT_HEAD_CHOICE_ID ? "draft-head" : "version")) {
        fail();
        return;
      }
      if (side === "A") sourceA = source;
      else sourceB = source;
      if (sourceA !== undefined && sourceB !== undefined) settle({ state: "ready", a, b, sourceA, sourceB });
    }

    const fail = () => settle({ state: "failed", a, b });
    // Start only after the effect has survived cleanup, including a development Strict Mode replay.
    queueMicrotask(() => {
      if (!active) return;
      void getCompareSource(chapterId, a, controller.signal).then(source => admit("A", source), fail);
      void getCompareSource(chapterId, b, controller.signal).then(source => admit("B", source), fail);
    });
    return () => {
      active = false;
      controller.abort();
      sourceA = sourceB = undefined;
    };
  }, [chapterId, pair]);

  useLayoutEffect(() => {
    if (pair.state === "loading" && retryFocus.current) {
      retryFocus.current = false;
      heading.current?.focus();
    }
  }, [pair]);

  const choices = versions.map(choice => ({
    ...choice, label: `v${choice.version_no} · ${sourceWord(choice.source)} · ${formatVersionDate(choice.at, timeZone)}`,
  }));
  const choiceIds = compareChoiceIds(choices.map(choice => choice.id), headEnabled);
  const choiceA = choices.find(item => item.id === pair.a);
  const choiceB = choices.find(item => item.id === pair.b);

  function choose(side: Side, id: string) {
    setPair(current => {
      if (current.state === "one" || current.a === id || current.b === id || !choiceIds.includes(id)) {
        return current;
      }
      return { state: "loading", a: side === "A" ? id : current.a, b: side === "B" ? id : current.b };
    });
  }

  function swap() {
    setPair(current => {
      if (current.state === "one") return current;
      const { a, b } = current;
      return current.state === "ready"
        ? { state: "ready", a: b, b: a, sourceA: current.sourceB, sourceB: current.sourceA }
        : { state: "loading", a: b, b: a };
    });
  }

  function selector(side: Side, input: string, selected: string, other: string) {
    return <div className="ax-compare__field">
      <label className="ax-compare__label" htmlFor={input}>Version {side}</label>
      <select id={input} className="ax-compare__select" data-part={side === "A" ? "select-a" : "select-b"}
        value={selected} onChange={event => choose(side, event.currentTarget.value)}>
        {choiceIds.filter(id => id !== other).map(id =>
          <option key={id} value={id}>{id === DRAFT_HEAD_CHOICE_ID ? copy["compare.headOption"] : choices.find(choice => choice.id === id)!.label}</option>)}
      </select>
    </div>;
  }

  return <section ref={root} className="ax-compare" data-surface="compare" data-state={deriving ? "loading" : pair.state} data-diff={view?.state} data-head-pair={headPair ? "true" : undefined}>
    <div className="ax-compare__column">
      <h2 ref={heading} data-part="heading" className="ax-compare__heading" tabIndex={-1}>{headEnabled ? copy["compare.headTitle"] : "Compare versions"}</h2>
      {pair.state !== "one" && <div data-part="controls" className="ax-compare__controls">
        {selector("A", selectA, pair.a, pair.b)}
        {selector("B", selectB, pair.b, pair.a)}
        <button type="button" data-part="swap" className="ax-button ax-button--secondary ax-compare__swap" onClick={swap}>Swap</button>
      </div>}
      {pair.state === "one" && <div className="ax-compare__one">
        <p data-part="one-version">One version so far</p>
        <VersionChip side="A" choice={choiceA} />
      </div>}
      {(pair.state === "loading" || deriving) && <div className="ax-compare__reading">
        <p role="status" data-part="status">{headPair ? copy["compare.headLoading"] : `Diffing at ledger ${Math.max(choiceA!.l_seq, choiceB!.l_seq)}`}</p>
        <div className="ax-reading-rule" aria-hidden="true" />
      </div>}
      {pair.state === "failed" && <div className="ax-compare__failure">
        <p role="alert" data-part="failure">{headPair ? copy["compare.headFailed"] : "These versions could not be opened."}</p>
        <button type="button" data-part="try-again" className="ax-button ax-button--secondary ax-compare__retry"
          onClick={event => {
            retryFocus.current = document.activeElement === event.currentTarget;
            setPair({ state: "loading", a: pair.a, b: pair.b });
          }}>Try again</button>
      </div>}
    </div>
    {view && <div data-part="diff-bar" className={headPair ? "ax-compare-diff__bar ax-compare-head__bar" : "ax-compare-diff__bar"}>
      <p data-part="diff-summary" className="ax-compare-diff__summary">{diffSummary(view, headPair)}</p>
      {view.state === "changes" && <>
        <button type="button" data-part="previous-change" className="ax-button ax-button--secondary ax-compare-diff__button"
          onClick={() => step("previous")}>{copy["compare.previousChange"]}</button>
        <button type="button" data-part="next-change" className="ax-button ax-button--secondary ax-compare-diff__button"
          onClick={() => step("next")}>{copy["compare.nextChange"]}</button>
        {currentChange !== null && <span data-part="change-position" role="status" className="ax-compare-diff__position">
          {changePositionLabel(currentChange, view.count)}
        </span>}
      </>}
      {headPair && pair.state === "ready" && <div data-part="head-disclosure" className="ax-compare-head__disclosure">
        <p id={snapshotId} data-part="head-snapshot-note" className="ax-compare-head__note">{copy["compare.headSnapshotNote"]}</p>
        <p id={readId} data-part="head-read-note" className="ax-compare-head__note">{copy["compare.headReadNote"]}</p>
        <p id={coverageId} data-part="head-coverage-note" className="ax-compare-head__note ax-compare-head__coverage">{copy["compare.headCoverageUnavailable"]}</p>
        <button type="button" data-part="refresh-head" className="ax-button ax-button--secondary ax-compare-head__refresh"
          onClick={event => {
            retryFocus.current = document.activeElement === event.currentTarget;
            setPair({ state: "loading", a: pair.a, b: pair.b });
          }}>{copy["compare.refreshHead"]}</button>
      </div>}
    </div>}
    {pair.state === "ready" && view !== null && <div data-part="panels" className="ax-compare__panels">
      <TextPanel side="A" choice={choiceA} source={pair.sourceA} headDescription={headDescription} segments={view?.state === "changes" ? view.a : undefined} currentChange={currentChange} />
      <TextPanel side="B" choice={choiceB} source={pair.sourceB} headDescription={headDescription} segments={view?.state === "changes" ? view.b : undefined} currentChange={currentChange} />
    </div>}
  </section>;
}
