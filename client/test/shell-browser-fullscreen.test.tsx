import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { copy } from "../src/copy";
import { useBrowserFullscreen } from "../src/shell/browserFullscreen";
import { Shell } from "../src/shell/Shell";
import { chapterPath, ok, proofRoutes, text, textPath, v1, v3 } from "./d20Fixtures";
import { compareEntry, openDraft, part, recordEditor } from "./d20Ui";
import { deferred, mockBinderApi, treeA } from "./helpers";

vi.mock("../src/editor/Editor", async original => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view);
    props.onReady?.(view);
  }} /> };
});

const success = "Full-screen on this device. Your menu bar and dock stay yours; press Esc to leave.";
const failure = "Full-screen could not be changed.";
const root = document.documentElement;
const status = () => part(document, "draft-fullscreen-status");
const button = () => screen.getByRole("button", { name: "Full-screen" });

test("Full-screen has one deck owner for each exact string", () => {
  const files = Object.fromEntries(["copy.ts", "draft/Draft.tsx", "shell/browserFullscreen.ts"].map(name =>
    [name, readFileSync("src/" + name, "utf8")]));
  for (const [key, literal, owner] of [
    ["draft.fullscreen", "Full-screen", "draft/Draft.tsx"],
    ["draft.fullscreenForeign", "Another element is in full-screen.", "draft/Draft.tsx"],
    ["draft.fullscreenEntered", success, "shell/browserFullscreen.ts"],
    ["draft.fullscreenRefused", failure, "shell/browserFullscreen.ts"],
  ] as const) {
    expect(copy[key]).toBe(literal);
    expect(Object.values(files).flatMap(file => file.split(JSON.stringify(literal)).slice(1))).toHaveLength(1);
    expect(files[owner]).toContain(`copy["${key}"]`);
  }
});

test("the pressed Full-screen underline is hidden from accessibility and follows actual ownership", async () => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  const { container } = render(<Shell tree={treeA} />);
  await openDraft(container);
  const selected = () => part(button(), "draft-fullscreen-indicator");
  expect(selected()).toBeNull();
  fireEvent.click(button());
  expect(selected()).toBeNull();
  await a.finish(0, root);
  expect(selected()).toHaveAttribute("aria-hidden", "true");
  expect(selected()).not.toHaveAttribute("tabindex");
  expect(selected()).toBeEmptyDOMElement();
  const foreign = document.createElement("div");
  document.body.append(foreign);
  act(() => a.change(foreign));
  expect(selected()).toBeNull();
  foreign.remove();
});

function media(initial: boolean, query: string) {
  const target = new EventTarget();
  return Object.assign(target, {
    matches: initial, media: query,
    set(matches: boolean) {
      this.matches = matches;
      target.dispatchEvent(Object.assign(new Event("change"), { matches, media: query }));
    },
  });
}

let reset: (() => void) | undefined;
function adapter({ ordinary = true, desktop = true, enabled = true }: {
  ordinary?: boolean; desktop?: boolean; enabled?: boolean
} = {}) {
  const browserMode = media(ordinary, "(display-mode: browser)");
  const desktopMode = media(desktop, "(min-width: 1024px) and (hover: hover) and (pointer: fine)");
  const fallback = media(false, "");
  const request = vi.fn(() => start("request root"));
  const exit = vi.fn(() => start("exit document"));
  const operations: { name: string; promise: ReturnType<typeof deferred<void>> }[] = [];
  let element: Element | null = null;
  function start(name: string) {
    const promise = deferred<void>();
    operations.push({ name, promise });
    return promise.promise;
  }
  const descriptors = [
    [document, "fullscreenElement", { get: () => element }],
    [document, "fullscreenEnabled", { get: () => enabled }],
    [root, "requestFullscreen", { value: request }],
    [document, "exitFullscreen", { value: exit }],
    [window, "matchMedia", { value: (q: string) => q === browserMode.media ? browserMode : q === desktopMode.media ? desktopMode : fallback }],
  ] as const;
  const saved = descriptors.map(([object, key]) => Object.getOwnPropertyDescriptor(object, key));
  for (const [object, key, descriptor] of descriptors) Object.defineProperty(object, key, { ...descriptor, configurable: true });
  function change(next: Element | null, target: EventTarget = next ?? root) {
    element = next;
    target.dispatchEvent(new Event("fullscreenchange", { bubbles: true }));
  }
  reset = () => {
    descriptors.forEach(([object, key], i) => {
      const previous = saved[i];
      if (previous) Object.defineProperty(object, key, previous);
      else Reflect.deleteProperty(object, key);
    });
  };
  return { browserMode, desktopMode, operations, request, exit, change, get element() { return element; },
    set element(value: Element | null) { element = value; }, trace: () => operations.map(op => op.name),
    fulfill: (i: number) => operations[i].promise.resolve(undefined),
    reject: (i: number) => operations[i].promise.reject(new Error("vetted test rejection")),
    finish: async (i: number, next: Element | null) => { await act(async () => {
      change(next); operations[i].promise.resolve(undefined);
    }); },
  };
}

afterEach(() => {
  cleanup();
  reset?.();
  reset = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function mount() {
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container);
  return { ...ui, view };
}

for (const order of ["event-first", "promise-first"] as const) {
  test(`AXB-0470/0471/0472/0474 ${order}: both receipts, stable live region, true media, no transport`, async () => {
    const a = adapter(), {calls} = mockBinderApi(proofRoutes);
    const {view, container} = await mount();
    const oldButton = button(), oldNote = status(), before = calls.length, originalDoc = view.state.doc;
    expect(oldNote).toBeEmptyDOMElement();
    expect(oldNote).toHaveAttribute("aria-live", "polite");
    expect(oldNote).toHaveAttribute("aria-atomic", "true");
    expect(oldButton.nextElementSibling).toBe(part(container, "save"));
    oldButton.focus();
    vi.useFakeTimers();
    fireEvent.click(oldButton);
    fireEvent.click(oldButton);
    expect(a.trace()).toEqual(["request root"]);
    expect(oldButton).toHaveAttribute("aria-disabled", "true");
    if (order === "event-first") {
      act(() => { a.browserMode.set(false); a.change(root); });
      expect(button()).toBe(oldButton);
      expect(oldButton).toHaveAttribute("aria-pressed", "true");
      expect(oldNote).toBeEmptyDOMElement();
      await act(async () => a.fulfill(0));
    } else {
      await act(async () => { a.browserMode.set(false); a.element = root; a.fulfill(0); });
      expect(oldNote).toBeEmptyDOMElement();
      act(() => a.change(root));
    }
    expect(status()).toBe(oldNote);
    expect(oldNote.textContent).toBe(success);
    expect(oldButton).toHaveFocus();
    expect(oldButton).toHaveAttribute("aria-disabled", "false");
    act(() => { vi.advanceTimersByTime(5999); });
    expect(oldNote.textContent).toBe(success);
    act(() => { vi.advanceTimersByTime(1); });
    expect(oldNote).toBeEmptyDOMElement();
    fireEvent.click(oldButton);
    expect(a.trace()).toEqual(["request root", "exit document"]);
    act(() => a.browserMode.set(true));
    await a.finish(1, null);
    expect(oldButton).toHaveAttribute("aria-pressed", "false");
    expect(oldButton).toHaveFocus();
    expect(view.state.doc).toBe(originalDoc);
    expect(part(container, "editor")).toBe(view.dom);
    expect(calls.slice(before)).toEqual([]);
  });
}

test.each([null, "foreign"])("AXB-0472: a matched entry interrupted by %s cannot later create notice", async (interruption) => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  await mount();
  fireEvent.click(button());
  const foreign = document.createElement("div");
  document.body.append(foreign);
  act(() => { a.change(root); a.change(interruption ? foreign : null); a.change(root); });
  await act(async () => a.fulfill(0));
  expect(status()).toBeEmptyDOMElement();
  act(() => a.change(null));
  foreign.remove();
});

test("AXB-0470/0472: initial/external root quiet, foreign reason and no operation", async () => {
  const a = adapter(), foreign = document.createElement("div");
  document.body.append(foreign);
  a.element = root;
  mockBinderApi(proofRoutes);
  await mount();
  expect(button()).toHaveAttribute("aria-pressed", "true");
  expect(status()).toBeEmptyDOMElement();
  act(() => { a.browserMode.set(false); a.change(foreign); });
  expect(button()).toHaveAttribute("aria-disabled", "true");
  expect(button()).toHaveAccessibleDescription("Another element is in full-screen.");
  fireEvent.click(button());
  expect(a.trace()).toEqual([]);
  act(() => { a.browserMode.set(true); a.change(null); a.change(root); });
  expect(status()).toBeEmptyDOMElement();
  act(() => a.change(null));
  foreign.remove();
});

test.each([{ordinary:false},{desktop:false},{enabled:false}])("AXB-0471: cold unavailable %j is absent and quiet", async options => {
  const a = adapter(options);
  mockBinderApi(proofRoutes);
  if (!options.ordinary && options.ordinary !== undefined) a.element = root;
  await mount();
  expect(screen.queryByRole("button", { name: "Full-screen" })).toBeNull();
  expect(status()).toBeEmptyDOMElement();
  act(() => a.change(null));
  expect(a.trace()).toEqual([]);
});

test("AXB-0474: exact refusal without replay; synchronous throw also refuses", async () => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  await mount();
  fireEvent.click(button());
  await act(async () => a.reject(0));
  expect(status().textContent).toBe(failure);
  expect(button()).toHaveAttribute("aria-pressed", "false");
  expect(a.trace()).toEqual(["request root"]);
  a.request.mockImplementationOnce(() => { throw TypeError("fixture"); });
  fireEvent.click(button());
  expect(status().textContent).toBe(failure);
  expect(button()).toHaveAttribute("aria-disabled", "false");
});

test.each([false, true])("AXB-0475: retired operation drains once, old success=%s", async (oldSuccess) => {
  const a = adapter(), {calls} = mockBinderApi(proofRoutes);
  const old = await mount();
  fireEvent.click(button());
  old.unmount();
  const {view, container} = await mount();
  const editorDoc = view.state.doc, before = calls.length, freshStatus = status();
  fireEvent.click(button());
  expect(a.trace()).toEqual(["request root"]);
  expect(freshStatus).toBeEmptyDOMElement();
  if (oldSuccess) {
    act(() => a.browserMode.set(false));
    await a.finish(0, root);
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(freshStatus).toBeEmptyDOMElement();
    fireEvent.click(button());
    act(() => a.browserMode.set(true));
    await a.finish(1, null);
  } else await act(async () => a.reject(0));
  expect(freshStatus).toBeEmptyDOMElement();
  const i = oldSuccess ? 2 : 1;
  fireEvent.click(button());
  const expected = oldSuccess ? ["request root", "exit document", "request root"] : ["request root", "request root"];
  expect(a.trace()).toEqual(expected);
  await act(async () => { a.element = root; a.fulfill(i); });
  expect(freshStatus).toBeEmptyDOMElement();
  expect(a.trace()).toEqual(expected);
  expect(view.state.doc).toBe(editorDoc);
  expect(part(container, "editor")).toBe(view.dom);
  act(() => a.change(root));
  expect(freshStatus.textContent).toBe(success);
  expect(a.trace()).toEqual(expected);
  expect(view.state.doc).toBe(editorDoc);
  expect(part(container, "editor")).toBe(view.dom);
  expect(calls.slice(before)).toEqual([]);
  act(() => a.change(null));
  expect(freshStatus).toBeEmptyDOMElement();
});

test("AXB-0471 AC4: Settings owns the text region and leaves no Full-screen activation", async () => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  const {view, container} = await mount();
  const originalEditor = view.dom;
  const previous = button();
  fireEvent.click(screen.getByRole("button", { name: "Commands" }));
  const find = screen.getByRole("textbox", { name: "Find a command" });
  fireEvent.change(find, { target: { value: "Set" } });
  fireEvent.keyDown(find, { key: "Enter" });
  expect(part(container, "draft-host")).toHaveAttribute("hidden");
  expect(screen.getByRole("link", { name: /^Back to/ })).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Full-screen" })).toBeNull();
  fireEvent.click(previous);
  expect(a.trace()).toEqual([]);
  expect(part(container, "editor")).toBe(originalEditor);
});

test("AXB-0472: prior notice deadline cannot clear a newer entry generation", async () => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  await mount();
  vi.useFakeTimers();
  fireEvent.click(button());
  await a.finish(0, root);
  expect(status().textContent).toBe(success);
  act(() => { vi.advanceTimersByTime(4000); });
  fireEvent.click(button());
  await a.finish(1, null);
  expect(status()).toBeEmptyDOMElement();
  fireEvent.click(button());
  await a.finish(2, root);
  act(() => { vi.advanceTimersByTime(2000); });
  expect(status().textContent).toBe(success);
  act(() => { vi.advanceTimersByTime(4000); });
  expect(status()).toBeEmptyDOMElement();
  act(() => a.change(null));
});

test("AXB-0470: foreign-target receipt cannot drain a fulfilled root lane", async () => {
  const a = adapter();
  mockBinderApi(proofRoutes);
  await mount();
  fireEvent.click(button());
  const unrelated = document.body.appendChild(document.createElement("div"));
  await act(async () => { a.change(unrelated); a.fulfill(0); });
  expect(button()).toHaveAttribute("aria-disabled", "true");
  expect(status()).toBeEmptyDOMElement();
  fireEvent.click(button());
  expect(a.trace()).toEqual(["request root"]);
  act(() => a.change(root));
  expect(button()).toHaveAttribute("aria-pressed", "true");
  expect(status()).toBeEmptyDOMElement();
  act(() => a.change(null));
  unrelated.remove();
});

test("AXB-0474: refusing native exit leaves actual root pressed and reports exact linked failure", async () => {
  const a = adapter(), {calls} = mockBinderApi(proofRoutes);
  const {container,view} = await mount();
  const from = calls.length, old = button(), originalDoc = view.state.doc;
  act(() => a.change(root));
  act(() => a.browserMode.set(false));
  old.focus();
  fireEvent.click(old);
  expect(a.trace()).toEqual(["exit document"]);
  await act(async () => a.reject(0));
  expect(status().textContent).toBe(failure);
  expect(a.element).toBe(root);
  expect(button()).toBe(old);
  expect(old).toHaveAttribute("aria-pressed", "true");
  expect(old).toHaveAttribute("aria-disabled", "false");
  expect(old).toHaveFocus();
  expect(a.trace()).toEqual(["exit document"]);
  expect(part(container, "editor")).toBe(view.dom);
  expect(view.state.doc).toBe(originalDoc);
  expect(calls.slice(from)).toEqual([]);
  act(() => { a.browserMode.set(true); a.change(null); });
});

test("AX-011/012: an old Document exit settles after the new Document enters without changing its witness", async () => {
  function makeDocument() {
    const doc = document.implementation.createHTMLDocument("independent fullscreen owner");
    const docRoot = doc.documentElement;
    let element: Element | null = null;
    const enter = deferred<void>(), exit = deferred<void>();
    const request = vi.fn(() => enter.promise), requestExit = vi.fn(() => exit.promise);
    const view = { matchMedia: (query: string) => media(true, query) };
    Object.assign(view, { top: view });
    Object.defineProperties(doc, {
      defaultView: { value: view },
      fullscreenElement: { get: () => element },
      fullscreenEnabled: { value: true },
      exitFullscreen: { value: requestExit },
    });
    Object.defineProperty(docRoot, "requestFullscreen", { value: request });
    return { doc, enter, exit, request, requestExit,
      set(next: Element | null) {
        element = next;
        const event = doc.createEvent("Event");
        event.initEvent("fullscreenchange", true, false);
        docRoot.dispatchEvent(event);
      },
    };
  }
  // Shell passes the Document to this production hook. Use separate Documents
  // here to exercise the actual lane WeakMap; Shell DOM/indicator is tested above.
  function Witness({doc}: {doc: Document}) {
    const { action, notice } = useBrowserFullscreen(doc, "owner", () => true);
    return <><button onClick={action?.activate} aria-pressed={action?.pressed} aria-busy={action?.pending}>Witness</button>
      <output>{notice}</output></>;
  }
  const a=makeDocument(), b=makeDocument();
  const first=render(<Witness doc={a.doc}/>);
  act(()=>a.set(a.doc.documentElement));
  const retired=first.getByRole("button");
  expect(retired).toHaveAttribute("aria-pressed","true");
  fireEvent.click(retired);
  expect(a.requestExit).toHaveBeenCalledTimes(1);
  expect(retired).toHaveAttribute("aria-busy","true");
  first.unmount();
  const second=render(<Witness doc={b.doc}/>);
  const active=second.getByRole("button"), live=second.getByRole("status");
  fireEvent.click(active);
  await act(async()=>b.enter.reject(new Error("controlled refusal")));
  expect(active).toHaveAttribute("aria-pressed","false");
  expect(live.textContent).toBe(failure);
  // A new adapter receipt for B is deliberately independent from A's exit.
  const retry=deferred<void>();
  b.request.mockImplementationOnce(()=>retry.promise);
  fireEvent.click(active);
  await act(async()=>{ b.set(b.doc.documentElement); retry.resolve(undefined); });
  expect(active).toHaveAttribute("aria-pressed","true");
  expect(live.textContent).toBe(success);
  expect(b.request).toHaveBeenCalledTimes(2);
  await act(async()=>{ a.set(null); a.exit.resolve(undefined); });
  expect(second.getByRole("button")).toBe(active);
  expect(active).toHaveAttribute("aria-pressed","true");
  expect(live.textContent).toBe(success);
});

test("AXB-0471: a live Compare Page leaves the hidden Draft without any Full-screen activation", async () => {
  const a = adapter();
  mockBinderApi([...proofRoutes, {method:"GET",path:textPath(v1),reply:ok(text(v1))},
    {method:"GET",path:textPath(v3),reply:ok(text(v3))}]);
  const {view,container} = await mount();
  const previous = button(), originalDoc = view.state.doc;
  fireEvent.click(await compareEntry(container));
  const compare = await screen.findByRole("button", {name:"Back to Ashfall, paragraph 1"});
  expect(compare).toHaveFocus();
  expect(part(container,"draft-host")).toHaveAttribute("hidden");
  expect(part(container,"draft-fullscreen")).toBeNull();
  fireEvent.click(previous);
  expect(a.trace()).toEqual([]);
  fireEvent.click(screen.getByRole("button",{name:"Back to Ashfall, paragraph 1"}));
  expect(view.dom).toHaveFocus();
  expect(view.state.doc).toBe(originalDoc);
  expect(button()).toHaveAttribute("aria-pressed","false");
});

test("AXB-0471: Snapshot's exact held and settled feedback survives separate Full-screen transitions", async () => {
  const a = adapter();
  const held = deferred<{status:number; body:unknown}>();
  const {calls} = mockBinderApi([...proofRoutes, {method:"POST",path:chapterPath+"/snapshots",reply:()=>held.promise}]);
  const {view,container} = await mount();
  const oldEditor = view.dom, originalDoc = view.state.doc;
  fireEvent.click(part(container,"snapshot"));
  fireEvent.change(part(container,"snapshot-name"),{target:{value:"Duplicate"}});
  fireEvent.click(part(container,"snapshot-submit"));
  const feedback = part(container,"snapshot-status");
  expect(feedback.textContent).toBe("Taking snapshot…");
  const before = calls.length;
  fireEvent.click(button());
  await a.finish(0,root);
  expect(status().textContent).toBe(success);
  expect(part(container,"snapshot-status")).toBe(feedback);
  expect(feedback.textContent).toBe("Taking snapshot…");
  await act(async()=>held.resolve({status:409,body:{error:{code:"snapshot_conflict",message:"untrusted",details:{reason:"name_exists"}}}}));
  const existingFailure=part(container,"snapshot-failure");
  expect(existingFailure.textContent).toBe("This version already has a snapshot name.");
  fireEvent.click(button());
  await a.finish(1,null);
  expect(part(container,"snapshot-failure")).toBe(existingFailure);
  expect(existingFailure.textContent).toBe("This version already has a snapshot name.");
  expect(status()).toBeEmptyDOMElement();
  expect(part(container,"editor")).toBe(oldEditor);
  expect(view.state.doc).toBe(originalDoc);
  expect(calls.slice(before)).toEqual([]);
});
