import type { Node } from "prosemirror-model";
import type { LineageChange } from "./paragraphLineage";
import { ParagraphLineageStep } from "./paragraphLineage";

export const CUT_MIME = "application/x-axis-draft-cut";
const prefix = "axis-cut-v1:";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && value.length === 36 && uuid.test(value);
const validId = (value: unknown): value is string =>
  typeof value === "string" && ((value.length === 14 && /^b_[0-9a-f]{12}$/.test(value)) ||
    (value.startsWith("dp_") && validUuid(value.slice(3))));
export type CutLineageChange = LineageChange;
export type CutEpisode = Readonly<{
  ticket: string;
  nodes: readonly Node[];
  ids: readonly string[];
  plain: string;
  afterCutGeneration: number;
  lineageDelta: readonly CutLineageChange[];
  placeholderId: string | null;
}>;

function boundedPlain(text: string): boolean {
  let count = 0;
  for (const char of text) {
    const point = char.codePointAt(0)!;
    if (++count > 1_000_000 || point === 0 || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

export function createDraftClipboardAuthority(options?: {newUuid?: () => string}) {
  const issued = new Set<string>();
  let reserved: string | null = null;
  let episode: CutEpisode | null = null;
  let destroyed = false;
  function invalidate(): void { episode = null; reserved = null; }
  function reserveTicket(): string {
    reserved = null;
    if (destroyed) throw new Error("Clipboard authority unavailable");
    let value: unknown;
    try { value = (options?.newUuid ?? (() => globalThis.crypto.randomUUID()))(); }
    catch { throw new Error("Clipboard authority unavailable"); }
    if (!validUuid(value) || issued.has(value)) throw new Error("Clipboard authority unavailable");
    issued.add(value);
    return reserved = prefix + value;
  }
  function publish(candidate: CutEpisode): void {
    const reservation = reserved;
    reserved = null;
    if (destroyed || reservation === null || candidate.ticket !== reservation ||
      !Number.isSafeInteger(candidate.afterCutGeneration) || candidate.afterCutGeneration < 1 ||
      candidate.nodes.length < 1 || candidate.nodes.length > 1_000_000 ||
      candidate.nodes.length !== candidate.ids.length || new Set(candidate.ids).size !== candidate.ids.length ||
      candidate.nodes.some((node,i) => node.type.name !== "paragraph" ||
        !validId(candidate.ids[i]) || node.attrs.block_uid !== candidate.ids[i]) ||
      candidate.plain !== candidate.nodes.map(node => node.textContent).join("\n\n") ||
      !boundedPlain(candidate.plain) ||
      (candidate.placeholderId !== null && (!validId(candidate.placeholderId) || candidate.ids.includes(candidate.placeholderId)))) {
      throw new Error("Clipboard authority unavailable");
    }
    let delta: readonly CutLineageChange[];
    try { delta = candidate.lineageDelta.length ? new ParagraphLineageStep(candidate.lineageDelta).changes : Object.freeze([]); }
    catch { throw new Error("Clipboard authority unavailable"); }
    episode = Object.freeze({...candidate, nodes: Object.freeze([...candidate.nodes]),
      ids: Object.freeze([...candidate.ids]), lineageDelta: delta});
  }
  function inspect(ticket: unknown, plain: unknown, generation: number, liveIds: ReadonlySet<string>): CutEpisode | null {
    if (destroyed || episode === null || typeof ticket !== "string" || ticket.length !== prefix.length + 36 ||
      !ticket.startsWith(prefix) || !validUuid(ticket.slice(prefix.length)) ||
      episode.ticket !== ticket || episode.plain !== plain ||
      episode.afterCutGeneration !== generation || episode.ids.some(id => liveIds.has(id))) return null;
    return episode;
  }
  function consume(ticket: string): void { if (episode?.ticket === ticket) episode = null; }
  function destroy(): void { invalidate(); destroyed = true; issued.clear(); }
  return {reserveTicket, publish, inspect, consume, invalidate, destroy};
}
