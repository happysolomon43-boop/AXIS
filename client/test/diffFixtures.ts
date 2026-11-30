import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { ComparePage, type CompareChoice } from "../src/history/ComparePage";
import { chapter, choices, rawV1, rawV2, v1, v2, v3, ok } from "./d20Fixtures";
import { mockApi } from "./helpers";

export const V1 = rawV1, V2 = rawV2, V3 = "";
export const K1 = "The cat sat on the mat.", K2 = "The dog sat on the rug.", K3 = K2;
export const K4 = "Lyra waits.", K5 = "Lyra waits. Dawn comes.";
export const K6 = Array.from({ length: 4000 }, (_, i) => "a" + (i + 1)).join(" ");
export const K7 = Array.from({ length: 4000 }, (_, i) => "b" + (i + 1)).join(" ");
export const K = { ...chapter, id: "ch_000000000004" };
export const kIds = Array.from({ length: 7 }, (_, i) => "ver_00000000001" + (i + 1));
export const kBodies = [K1, K2, K3, K4, K5, K6, K7];
export const kChoices: CompareChoice[] = kIds.map<CompareChoice>((id, i) => ({
  id, chapter_id: K.id, version_no: i + 1, source: "draft_edit",
  at: new Date(Date.UTC(2026, 10, 16, 10 + i)).toISOString(), l_seq: 51 + i,
})).reverse();
export const fixturePairs = [[V1, V2], [V1, V3], [K1, K2], [K4, K5], ["a b", "b a"], [K6, K7]] as const;
export const storedPath = (chapterId: string, id: string) => "/api/chapters/" + chapterId + "/versions/" + id + "/text";
export const storedReply = (chapterId: string, id: string, content: string) => ok({ chapter_id: chapterId, version_id: id, content });
export const root = (container: ParentNode) => container.querySelector<HTMLElement>('[data-surface="compare"]')!;
export const part = (container: ParentNode, name: string) => container.querySelector<HTMLElement>('[data-part="' + name + '"]')!;
export const source = (side: "A" | "B") => screen.getByRole("region", { name: "Text " + side }).firstElementChild!;
export function assertUnmarkedNode(side: "A" | "B", body: string) {
  const el = source(side);
  if (el.textContent !== body || el.childNodes.length !== (body === "" ? 0 : 1) ||
      (body !== "" && (el.firstChild?.nodeType !== Node.TEXT_NODE || el.firstChild.nodeValue !== body))) {
    throw new Error("Unmarked source node invariant failed");
  }
}
export async function mountPair(a: string, b: string, overrides: Record<string, string> = {}) {
  const isC = choices.some(choice => choice.id === a);
  const chapterId = isC ? chapter.id : K.id;
  const versions = isC ? choices : kChoices;
  const bodies: Record<string, string> = isC ? { [v1]: V1, [v2]: V2, [v3]: V3 } :
    Object.fromEntries(kIds.map((id, i) => [id, kBodies[i]]));
  Object.assign(bodies, overrides);
  const { calls } = mockApi(versions.map(({ id }) => ({
    method: "GET", path: storedPath(chapterId, id), reply: storedReply(chapterId, id, bodies[id]),
  })));
  const ui = render(createElement(ComparePage, { chapterId, versions, a, b, timeZone: "UTC" }));
  await screen.findByRole("region", { name: "Text A" });
  return { ...ui, calls, page: root(ui.container) };
}

export function recordScrolling() {
  const previous = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  const calls: { text: string | null; options: ScrollIntoViewOptions | undefined }[] = [];
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true,
    value: function(this: Element, options?: ScrollIntoViewOptions) { calls.push({ text: this.textContent, options }); },
  });
  return { calls, restore: () => {
    if (previous) Object.defineProperty(Element.prototype, "scrollIntoView", previous);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }};
}
