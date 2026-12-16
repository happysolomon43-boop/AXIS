export type ToastAction = { label: string; run: () => void };
type Notice = { id: number; sentence: string; action?: ToastAction };
type Pause = "hover" | "focus";
type Card = {
  notice: Notice; interacting: Set<Pause>; left: number; since: number | null;
  timer: ReturnType<typeof setTimeout> | null; generation: number;
};
const empty: readonly Notice[] = Object.freeze([]);
export function createCompletionToasts(dwell = 6000, now = () => performance.now()) {
  let cards: Card[] = [], hidden = false, sequence = 0, seen = new WeakSet<object>();
  let snapshot = empty;
  const subscribers = new Set<() => void>();
  function emit() {
    snapshot = cards.length ? cards.map(c => c.notice) : empty;
    subscribers.forEach(f => f());
  }
  function stop(c: Card) {
    if (c.timer !== null) clearTimeout(c.timer);
    c.timer = null;
    if (c.since !== null) c.left = Math.max(0,c.left - (now() - c.since));
    c.since = null; c.generation++;
  }
  function remove(c: Card) {
    stop(c); cards = cards.filter(entry => entry !== c); emit();
  }
  function sync(c: Card) {
    if (hidden || c.interacting.size) { stop(c); return; }
    if (c.timer !== null) return;
    const generation = ++c.generation;
    c.since = now();
    c.timer = setTimeout(() => {
      if (generation === c.generation && cards.includes(c)) remove(c);
    },c.left);
  }
  return {
    subscribe: (f: () => void) => { subscribers.add(f); return () => { subscribers.delete(f); }; },
    snapshot: () => snapshot,
    show: (receipt: object,sentence: string,action?: ToastAction) => {
      if (seen.has(receipt)) return;
      seen.add(receipt);
      if (cards.length >= 2) {
        const prior = cards.find(entry => !entry.interacting.size);
        if (!prior) return;
        stop(prior);cards = cards.filter(entry => entry !== prior);
      }
      const card: Card = {notice:{id:++sequence,sentence,action},interacting:new Set(),left:dwell,since:null,timer:null,generation:0};
      cards = [...cards,card];sync(card);emit();
    },
    pause: (id: number,type: Pause,paused: boolean) => {
      const c=cards.find(entry=>entry.notice.id===id);
      if (!c) return;
      if (paused) c.interacting.add(type); else c.interacting.delete(type);
      sync(c);
    },
    setHidden: (value: boolean) => {
      if (hidden === value) return;
      hidden = value; cards.forEach(sync);
    },
    act: (id: number) => {
      const c=cards.find(entry=>entry.notice.id===id);
      if (!c?.notice.action) return;
      const run=c.notice.action.run;
      remove(c);run();
    },
    clear: () => {
      cards.forEach(stop);cards=[];seen=new WeakSet<object>();emit();
    },
  };
}
export type CompletionToasts = ReturnType<typeof createCompletionToasts>;
