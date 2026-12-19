import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { chapterPath, history, ok, proofRoutes, text, textPath, v1, v3 } from "./d20Fixtures";
import { compareEntry, openDraft, part, recordEditor } from "./d20Ui";
import { deferred, mockBinderApi as mockApi, treeA } from "./helpers";

vi.mock("../src/editor/Editor", async original => {
  const { Editor } = await original<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) => <Editor {...props} onReady={view => {
    recordEditor(view); props.onReady?.(view);
  }} /> };
});

const selector = '.ax-compare-host[data-compare-entry="true"]';
const target = () => document.querySelector<HTMLElement>(selector);
const workingPath = chapterPath + "/working-state?view=editor-lineage";
const paths = [textPath(v1), textPath(v3)];
const pair = [v1, v3].map(id => ({ method: "GET", path: textPath(id), reply: ok(text(id)) }));
const comparison = (calls: { method: string; path: string }[], from: number) =>
  calls.slice(from).filter(c => c.path === workingPath || c.path.includes("/text")).map(c => [c.method, c.path]).sort();
const launchCases = [["Compare", "Compare versions"], ["Compare with Draft head", "Compare versions and Draft head"]] as const;

test.each(launchCases)("AXB-0462/0463: first admitted %s commit owns exactly one ready-to-use host", async (label, name) => {
  const a = deferred<ReturnType<typeof ok>>(), b = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([
    ...proofRoutes.map(route => route.path === workingPath
      ? { ...route, reply: (_: unknown, n: number) => n === 0 ? route.reply : b.promise } : route),
    { method: "GET", path: textPath(v1), reply: () => a.promise },
    { method: "GET", path: textPath(v3), reply: () => b.promise },
  ]);
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container), draft = part(ui.container, "draft-host");
  await compareEntry(ui.container);
  const button = screen.getByRole("button", { name: label }), from = calls.length;
  fireEvent.click(button);
  const page = target();
  expect(page).not.toBeNull();
  expect(document.querySelectorAll(selector)).toHaveLength(1);
  expect(page).toContainElement(screen.getByRole("heading", { name }));
  expect(screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" })).toHaveFocus();
  const captionAction = screen.getByRole("button", { name: "Back to Ashfall, paragraph 1", exact: true });
  expect(captionAction.querySelector('[data-part="compare-back-full"]')).toHaveTextContent("Back to Ashfall, paragraph 1");
  expect(captionAction.querySelector('[data-part="compare-back-compact"]')).toHaveTextContent(/^Back$/);
  expect(captionAction.nextElementSibling).toHaveAttribute("data-part", "compare-back-context");
  expect(captionAction.nextElementSibling).toHaveTextContent(/^Ashfall$/);
  expect(draft).toHaveAttribute("hidden");
  expect(draft).toContainElement(view.dom);
  expect(ui.container.querySelectorAll('[data-part="draft-host"]')).toHaveLength(1);
  await waitFor(() => expect(comparison(calls, from)).toHaveLength(2));
  await act(async () => {
    a.resolve(ok(text(v1)));
    b.resolve(label === "Compare" ? ok(text(v3)) : proofRoutes.find(route => route.path === workingPath)!.reply);
  });
  await screen.findByRole("region", { name: "Text A" });
  expect(target()).toBe(page);
  fireEvent.click(screen.getByRole("button", { name: "Back to Ashfall, paragraph 1" }));
  expect(target()).toBeNull();
  expect(draft).not.toHaveAttribute("hidden");
  expect(page?.isConnected).toBe(false);
  expect(view.dom).toHaveFocus();
});

test("AXB-0463 AC3: Back retires the marker before held pair bodies arrive", async () => {
  const replies = [deferred<ReturnType<typeof ok>>(), deferred<ReturnType<typeof ok>>()];
  const { calls } = mockApi([...proofRoutes, ...pair.map((route, i) => ({ ...route, reply: () => replies[i].promise }))]);
  const ui = render(<Shell tree={treeA} />);
  await openDraft(ui.container);
  fireEvent.click(await compareEntry(ui.container));
  const page = target();
  expect(page).not.toBeNull();
  await waitFor(() => expect(calls.filter(c => paths.includes(c.path))).toHaveLength(2));
  fireEvent.click(part(page!, "compare-back"));
  expect(target()).toBeNull();
  expect(page?.isConnected).toBe(false);
  await act(async () => { replies[0].resolve(ok(text(v1))); replies[1].resolve(ok(text(v3))); });
  expect(target()).toBeNull();
});

test("AXB-0464: singleton commits existing copy and no pair transport", async () => {
  const { calls } = mockApi(proofRoutes.map(route => route.path === chapterPath + "/history"
    ? { ...route, reply: ok({ ...history, versions: history.versions.filter(v => v.id === v1), active_version_id: v1 }) }
    : route));
  const ui = render(<Shell tree={treeA} />);
  await openDraft(ui.container);
  const button = await compareEntry(ui.container), from = calls.length;
  fireEvent.click(button);
  expect(screen.getByText("One version so far")).toBeVisible();
  expect(target()).toContainElement(screen.getByText("One version so far"));
  expect(comparison(calls, from)).toEqual([]);
  expect(calls.slice(from).every(c => c.method === "GET")).toBe(true);
});

test.each(launchCases)("AXB-0465: refusing composing %s does not replay after compositionend", async label => {
  const { calls } = mockApi([...proofRoutes, ...pair]);
  const ui = render(<Shell tree={treeA} />);
  const view = await openDraft(ui.container);
  await compareEntry(ui.container);
  const button = screen.getByRole("button", { name: label }), from = calls.length;
  fireEvent.compositionStart(view.dom);
  button.focus();
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveFocus();
  expect(target()).toBeNull();
  await act(async () => { fireEvent.compositionEnd(view.dom); });
  await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
  expect(target()).toBeNull();
  expect(comparison(calls, from)).toEqual([]);
});

test("AXB-0466: 404, native Retry and ready Swap retain the launch and make only the deliberate reads", async () => {
  const retry = deferred<ReturnType<typeof ok>>();
  const { calls } = mockApi([...proofRoutes, ...pair.map((route, i) => i === 0 ? {
    ...route, reply: (_: unknown, n: number) => n === 0
      ? { status: 404, body: { error: { code: "not_found", message: "Version not found", details: null } } }
      : retry.promise,
  } : route)]);
  const ui = render(<Shell tree={treeA} />);
  await openDraft(ui.container);
  const button = await compareEntry(ui.container), from = calls.length;
  fireEvent.click(button);
  const page = target();
  expect(page).not.toBeNull();
  const failure = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByText("These versions could not be opened.")).toBeVisible();
  expect(target()).toBe(page);
  failure.focus();
  fireEvent.click(failure);
  expect(target()).toBe(page);
  expect(screen.getByRole("heading", { name: "Compare versions" })).toHaveFocus();
  await act(async () => retry.resolve(ok(text(v1))));
  await screen.findByRole("region", { name: "Text A" });
  expect(target()).toBe(page);
  fireEvent.click(screen.getByRole("button", { name: /Swap/ }));
  expect(target()).toBe(page);
  expect(comparison(calls, from)).toEqual(paths.flatMap(p => [["GET", p], ["GET", p]]).sort());
});
