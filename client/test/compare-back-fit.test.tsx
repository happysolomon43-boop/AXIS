import { act, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CompareBack } from "../src/history/CompareBack";

test("AXB-0512 ignores a retired observer and font continuation, preserving the current native Back", async () => {
  const queued: ResizeObserverCallback[] = [];
  const disconnect = vi.fn();
  class Observer {
    constructor(callback: ResizeObserverCallback) { queued.push(callback); }
    observe() {}
    disconnect = disconnect;
  }
  let settle!: () => void;
  const fonts = new EventTarget();
  Object.assign(fonts, { ready: new Promise<void>(resolve => { settle = resolve; }) });
  const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
  vi.stubGlobal("ResizeObserver", Observer);
  const query = vi.fn(() => ({ matches: true }));
  vi.stubGlobal("matchMedia", query);
  const place = (title: string) => ({ kind: "named", title, paragraph: 3 } as const);
  const tree = (id: string, title: string) => <div key={id}>
    <CompareBack place={place(title)} theme="light" profile="literary" size={800} onReturn={() => {}} />
  </div>;
  const view = render(tree("A", "First"));
  try {
    const a = queued[0];
    view.rerender(tree("B", "Second"));
    const back = screen.getByRole("button", { name: "Back to Second, paragraph 3" });
    back.focus();
    const calls = query.mock.calls.length;
    act(() => a([], {} as ResizeObserver));
    expect(query).toHaveBeenCalledTimes(calls);
    await act(async () => { settle(); });
    expect(query).toHaveBeenCalledTimes(calls + 1);
    expect(back).toHaveFocus();
    expect(screen.getByRole("button", { name: "Back to Second, paragraph 3" })).toBe(back);
    expect(disconnect).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
    if (descriptor) Object.defineProperty(document, "fonts", descriptor);
    else Reflect.deleteProperty(document, "fonts");
  }
});
