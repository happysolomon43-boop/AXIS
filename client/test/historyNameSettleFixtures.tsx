import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect } from "vitest";
import { History } from "../src/history/History";
import type { HistoryItem } from "../src/api/types";
import { reply } from "./d06.fixtures";
import { historyPath } from "./historyFixtures";
import { mockBinderApi } from "./helpers";
import { chapterA, eligible, errorReply, historyNamed, namePath, named, seriesId, snapshot } from "./namedCutFixtures";

export const label = "Before the bell";
export const namedFixture = (v: HistoryItem = eligible, n = label) => ({
  ...historyNamed, versions: historyNamed.versions.map(row => row.id === v.id
    ? { ...row, snapshot: snapshot(v, n), can_name_snapshot: false } : row)
});
export const success = reply({ snapshot: snapshot(eligible, label) }, 201);
export const refusal = errorReply(400, "validation_failed", { errors: [{ path: "/name", message: "bad" }] });
export const settlementCalls = [["GET", historyPath], ["POST", namePath], ["GET", historyPath]];
export type Handler = Parameters<typeof mockBinderApi>[0][number];
export function mount(get: Handler["reply"], post: Handler["reply"] = success, extra: Handler[] = []) {
  const api = mockBinderApi([{ method:"GET", path:historyPath, reply:get }, { method:"POST", path:namePath, reply:post }, ...extra]);
  const view = (token = 0, key = "original") => <History key={key} chapterId={chapterA.id} seriesId={seriesId} refreshToken={token} timeZone="UTC" />;
  const ui = render(view());
  const row = (id = eligible.id) => ui.container.querySelector<HTMLElement>(`[data-part="version"][data-version-id="${id}"]`)!;
  const part = (p: string, root: ParentNode = ui.container) => root.querySelector<HTMLElement>(`[data-part="${p}"]`)!;
  const input = () => part("snapshot-name-input") as HTMLInputElement;
  const status = () => part("snapshot-name-status").textContent;
  const posts = () => api.calls.filter(c => c.method === "POST" && c.path === namePath);
  const calls = () => api.calls.map(c => [c.method, c.path]);
  const markers = () => [...ui.container.querySelectorAll('[data-part="snapshot-name"][data-name-settle="true"]')]
    .map(el => el.closest<HTMLElement>("[data-version-id]")!.dataset.versionId!).sort();
  const order = () => [...ui.container.querySelectorAll<HTMLElement>('[data-part="version"]')].map(el=>el.dataset.versionId);
  const focus = () => (document.activeElement as HTMLElement)?.dataset.part;
  const z = () => ({markerRows:markers(), status:status(), owner:focus(), form:!!part("snapshot-name-form"), posts:posts().length});
  const ready = async () => { await waitFor(() => expect(row()).toBeInTheDocument()); };
  const edit = (value: string) => fireEvent.change(input(), {target: {value}});
  const open = (id = eligible.id) => fireEvent.click(part("snapshot-name-action", row(id)));
  const submit = () => {
    part("snapshot-name-submit").focus();
    fireEvent.submit(part("snapshot-name-form"));
  };
  const activate = async () => {
    await ready(); open(); edit(label); submit();
    await waitFor(() => expect(z().markerRows).toEqual([eligible.id]));
    await act(async () => {});
  };
  const unrelated = () => {
    const element = row(named.id), text = element.textContent;
    return () => row(named.id) === element && row(named.id).textContent === text && row(named.id).dataset.versionId === named.id;
  };
  return {...ui, ...api, rawCalls:api.calls, row, part, input, status, posts, z, markers, order, calls, ready, edit, open, submit, activate, unrelated,
    update: (token: number, key?: string) => ui.rerender(view(token,key))};
}
