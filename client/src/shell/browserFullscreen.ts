import { useLayoutEffect, useRef, useState } from "react";

const browserQuery = "(display-mode: browser)";
const desktopQuery = "(min-width: 1024px) and (hover: hover) and (pointer: fine)";
const entered = "Full-screen on this device. Your menu bar and dock stay yours; press Esc to leave.";
const refused = "Full-screen could not be changed.";
const dwellNote = 6000;

type View = { available: boolean; pressed: boolean; pending: boolean; foreign: boolean };
const absent: View = { available: false, pressed: false, pending: false, foreign: false };
type Operation = {
  enter: boolean;
  event: boolean;
  fulfilled: boolean;
  interrupted: boolean;
  publish: (result: string) => void;
};
type Subscriber = (view: View) => void;
const documents = new WeakMap<Document, FullscreenDocument>();

class FullscreenDocument {
  private qualified = false;
  private lane: Operation | null = null;
  private readonly listeners = new Set<Subscriber>();
  private readonly media: readonly [MediaQueryList, MediaQueryList] | null;
  private listening = false;

  constructor(private readonly doc: Document) {
    const view = doc.defaultView;
    this.media = view?.top === view && typeof view?.matchMedia === "function"
      ? [view.matchMedia(browserQuery), view.matchMedia(desktopQuery)] : null;
  }

  private ordinaryEntry() {
    return !!this.media?.every(query => query.matches && typeof query.addEventListener === "function") && this.doc.fullscreenEnabled === true &&
      typeof this.doc.documentElement.requestFullscreen === "function" && typeof this.doc.exitFullscreen === "function";
  }

  private snapshot(): View {
    const element = this.doc.fullscreenElement;
    const pending = this.lane !== null;
    const ordinary = this.ordinaryEntry();
    this.qualified = ordinary || (this.qualified && (element != null || pending));
    const available = this.qualified;
    return { available, pending, pressed: available && element === this.doc.documentElement,
      foreign: available && element != null && element !== this.doc.documentElement };
  }

  private notify = () => {
    const view = this.snapshot();
    for (const listener of this.listeners) listener(view);
  };

  private changed = (event: Event) => {
    const op = this.lane;
    if (op) {
      const root = this.doc.documentElement;
      const element = this.doc.fullscreenElement;
      if (op.enter && ((op.event && element !== root) ||
        (event.target !== root && element != null && element !== root))) op.interrupted = true;
      if (event.target === root) {
        op.event = true;
        if (op.enter && element !== root) op.interrupted = true;
      }
    }
    this.notify();
    if (op) this.finish(op);
  };

  private listen() {
    if (this.listening) return;
    this.listening = true;
    this.doc.addEventListener("fullscreenchange", this.changed);
    for (const query of this.media ?? []) query.addEventListener?.("change", this.notify);
  }

  private release() {
    if (this.listeners.size || this.lane || !this.listening) return;
    this.listening = false;
    this.doc.removeEventListener("fullscreenchange", this.changed);
    if (this.doc.fullscreenElement == null) documents.delete(this.doc);
    for (const query of this.media ?? []) query.removeEventListener?.("change", this.notify);
  }

  subscribe(listener: Subscriber) {
    this.listeners.add(listener);
    this.listen();
    listener(this.snapshot());
    return () => { this.listeners.delete(listener); this.release(); };
  }

  private finish(op: Operation) {
    if (this.lane !== op || !op.fulfilled || !op.event) return;
    if (op.enter && !op.interrupted && this.doc.fullscreenElement === this.doc.documentElement) op.publish(entered);
    this.lane = null;
    this.notify();
    this.release();
  }

  activate(clear: () => void, publish: Operation["publish"]) {
    const {available, foreign, pressed, pending} = this.snapshot();
    if (!available || foreign || pending || (!pressed && !this.ordinaryEntry())) return;
    const enter = !pressed;
    if (!enter && typeof this.doc.exitFullscreen !== "function") return;
    clear();
    const op: Operation = { enter, event: false, fulfilled: false, interrupted: false, publish };
    this.lane = op;
    this.listen();
    const reject = () => {
      if (this.lane !== op) return;
      if (enter ? this.doc.fullscreenElement !== this.doc.documentElement : this.doc.fullscreenElement != null) {
        op.publish(refused);
      }
      this.lane = null;
      this.notify();
      this.release();
    };
    try {
      const receipt = enter ? this.doc.documentElement.requestFullscreen() : this.doc.exitFullscreen();
      void receipt.then(() => {
        if (this.lane !== op) return;
        op.fulfilled = true;
        this.finish(op);
      }, reject);
    } catch {
      reject();
    }
    this.notify();
  }
}

export type DraftFullscreenAction = Pick<View, "foreign" | "pending" | "pressed"> & { activate: () => void };

export function useBrowserFullscreen(doc: Document, ownerKey: string | null, stillOwnsDraft: () => boolean) {
  const [view, setView] = useState(absent);
  const [notice, setNotice] = useState("");
  const status = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ui = useRef<{ clear: () => void; publish: (value: string) => void } | null>(null);
  const lane = useRef<FullscreenDocument | null>(null);

  useLayoutEffect(() => {
    let manager = documents.get(doc);
    if (!manager) {
      manager = new FullscreenDocument(doc);
      documents.set(doc, manager);
    }
    lane.current = manager;
    const stop = manager.subscribe(next => {
      if (!next.pressed && status.current === entered) ui.current?.clear();
      setView(previous => Object.keys(previous).every(key => previous[key as keyof View] === next[key as keyof View])
        ? previous : next);
    });
    return () => { lane.current = null; stop(); };
  }, [doc]);

  useLayoutEffect(() => {
    const clear = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      status.current = "";
      setNotice("");
    };
    const binding = {
      clear,
      publish(value: string) {
        if (ui.current !== binding) return;
        clear();
        status.current = value;
        setNotice(value);
        const deadline = setTimeout(() => {
          if (ui.current === binding && timer.current === deadline) clear();
        }, dwellNote);
        timer.current = deadline;
      },
    };
    ui.current = binding;
    return () => {
      ui.current = null;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      status.current = "";
    };
  }, [ownerKey]);

  useLayoutEffect(() => { setNotice(""); }, [ownerKey]);

  const action: DraftFullscreenAction | undefined = view.available && ownerKey !== null ? {
    pending: view.pending,
    pressed: view.pressed,
    foreign: view.foreign,
    activate() {
      const binding = ui.current;
      if (!binding || !stillOwnsDraft()) return;
      lane.current?.activate(binding.clear, value => {
        if (stillOwnsDraft()) binding.publish(value);
      });
    },
  } : undefined;
  return { action, notice };
}
