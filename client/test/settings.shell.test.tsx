import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EditorView } from "prosemirror-view";
import { afterEach, expect, test, vi } from "vitest";
import { Shell } from "../src/shell/Shell";
import { appearanceKey } from "../src/settings/deviceAppearance";
import { chapterList, chapterPath, detailText, fourRows, reply } from "./d06.fixtures";
import { draftNone } from "./draftFixtures";
import { chaptersPath, mockBinderApi as mockApi, treeA } from "./helpers";
import { workingRead } from "./writeFixtures";

const captured = vi.hoisted(() => ({ view: null as EditorView | null }));
vi.mock("../src/editor/Editor", async (load) => {
  const { Editor } = await load<typeof import("../src/editor/Editor")>();
  return { Editor: (props: Parameters<typeof Editor>[0]) =>
    <Editor {...props} onReady={view => { captured.view = view; props.onReady?.(view); }} /> };
});

afterEach(() => { cleanup(); localStorage.removeItem(appearanceKey); vi.restoreAllMocks(); });

async function setup() {
  const api = mockApi([
    { method: "GET", path: chaptersPath, reply: chapterList(fourRows.slice(0, 1)) },
    workingRead(chapterPath, reply(detailText), reply(draftNone)),
  ]);
  const { container } = render(<Shell tree={treeA} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open Chapter 1: Title" }));
  await waitFor(() => expect(container.querySelector("[data-surface=draft]")).toHaveAttribute("data-state", "clean"));
  return { ...api, container, view: captured.view! };
}

test("commands, real rows, appearance, and exact draft return do not send requests", async () => {
  const { calls, container, view } = await setup();
  const before = calls.length;
  act(() => view.focus());
  const doc = view.state.doc;
  const position = view.state.selection.toJSON();
  const region = container.querySelector<HTMLElement>("[data-region=text]")!;
  region.scrollTop = 47;
  const capture = fireEvent.keyDown(view.dom, { key: "k", ctrlKey: true });
  expect(capture).toBe(false);
  const palette = screen.getByRole("dialog", { name: "Commands" });
  const input = within(palette).getByRole("textbox", { name: "Find a command" });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "nonsense" } });
  expect(within(palette).getByRole("status")).toHaveTextContent("No matching commands.");
  fireEvent.change(input, { target: { value: "Set" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const back = screen.getByRole("link", { name: "Back to Title, paragraph 1" });
  expect(back).toHaveFocus();
  expect(view.dom.closest("[data-part=draft-host]")).toHaveAttribute("hidden");
  fireEvent.click(screen.getByRole("button", { name: "This Book" }));
  expect(screen.getByText("No settings in this scope.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "sepia" } });
  fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "22" } });
  expect(localStorage.getItem(appearanceKey)).toBe('{"theme":"sepia","pageSize":22}');
  expect(container.querySelector("[data-part=theme-specimen]")).toHaveAttribute("data-theme","sepia");
  fireEvent.keyDown(back, { key: "Escape" });
  expect(view.dom).toHaveFocus();
  expect(region.scrollTop).toBe(47);
  expect(captured.view).toBe(view);
  expect(view.state.doc).toBe(doc);
  expect(view.state.selection.toJSON()).toEqual(position);
  expect(view.dom.closest(".ax-leaf")).toHaveAttribute("data-theme", "sepia");
  expect(calls).toHaveLength(before);
});

test("does not hijack IME; pointer opens Commands and Escape closes to the trigger", async () => {
  const { view } = await setup();
  fireEvent.compositionStart(view.dom);
  expect(fireEvent.keyDown(view.dom, { key: "k", ctrlKey: true })).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.compositionEnd(view.dom);
  const button = screen.getByRole("button", { name: "Commands" });
  fireEvent.click(button);
  const input = screen.getByRole("textbox", { name: "Find a command" });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button).toHaveFocus();
});

test("Compare uses the device appearance and does not open a competing Commands panel", async () => {
  const { ok, proofRoutes, text, textPath, v1, v3 } = await import("./d20Fixtures");
  const { compareEntry } = await import("./d20Ui");
  localStorage.setItem(appearanceKey, '{"theme":"dark","pageSize":24}');
  mockApi([...proofRoutes,
    { method: "GET", path: textPath(v1), reply: ok(text(v1)) },
    { method: "GET", path: textPath(v3), reply: ok(text(v3)) },
  ]);
  const { container } = render(<Shell tree={treeA} />);
  fireEvent.click(await screen.findByRole("button", { name: /Open Chapter 1/ }));
  const open = await compareEntry(container);
  await waitFor(() => expect(open).not.toHaveAttribute("aria-disabled"));
  const view = captured.view!;
  fireEvent.click(open);
  const heading = await screen.findByRole("heading", { name: "Compare versions" });
  const compare = heading.closest<HTMLElement>('[data-region="page"]')!;
  expect(compare.dataset.theme).toBe("dark");
  expect(compare.style.getPropertyValue("--ax-page-size")).toBe("24px");
  expect(fireEvent.keyDown(heading, { key: "k", ctrlKey: true })).toBe(true);
  expect(screen.queryByRole("dialog", { name: "Commands" })).toBeNull();
  fireEvent.keyDown(heading, { key: "Escape" });
  expect(captured.view).toBe(view);
  expect(view.dom.closest<HTMLElement>(".ax-leaf")?.style.getPropertyValue("--ax-page-size")).toBe("24px");
});
