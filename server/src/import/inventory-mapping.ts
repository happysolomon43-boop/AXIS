import { createHash } from "node:crypto";
import type { Admission, ImportItem } from "./inventory-contract.js";
import { ImportInventoryError, validateAdmission } from "./inventory-contract.js";
import type { TransferReadResult } from "./transfer-read.js";

type Readback = Extract<TransferReadResult, { ok: true }>;
type Role = Readback["items"][number]["role"];
export type ImportSelection = Omit<Admission, "items" | "source_hash"> & { book_id: string | null };
const destinations = {
  heading: "document_structure", paragraph: "manuscript_block",
  chapter: "manuscript_chapter", frontmatter: "frontmatter_draft", backmatter: "backmatter_draft",
} as const satisfies Record<Role, string>;
type Destination = typeof destinations[Role];
type ProposalRow = {
  ordinal: number;
  disposition: "mapped" | "kept_unmapped";
  proposed_destination: Destination;
  authority: "none" | "draft_only";
  reason: "book_not_selected" | null;
};
type PriorWitness = { source_id: string | null; path: string | null };
export type PriorClue = PriorWitness & { fingerprint: string };
type DuplicateGroup = { fingerprint: string; incoming_ordinals: number[]; prior: PriorWitness[] };
type ParsedCounts = { source_items: number; mapped: number; kept_unmapped: number; source_rejections: 0 };
export type InspectionMapped = {
  status: "mapped";
  admission: Admission;
  book_id: string | null;
  document_title: string | null;
  rows: ProposalRow[];
  duplicate_groups: DuplicateGroup[];
  counts: ParsedCounts;
};

function projectItem(x: Readback["items"][number], adapter: Readback["source"]["format"]): ImportItem {
  if (adapter === "epub" && !x.id.startsWith("spine:")) throw new ImportInventoryError("invalid_inventory");
  return {
    source_id: adapter === "docx" ? null : x.id.slice("spine:".length),
    kind: x.role === "heading" ? "structure" : "manuscript",
    path: x.partPath,
    fingerprint: createHash("sha256").update(JSON.stringify([x.role, x.text, x.acceptedText])).digest("hex"),
    labels: [], links: [], anchor: null,
    payload: { position: x.position, role: x.role, original: x.text, accepted: x.acceptedText },
  };
}

export function mapTransferInventory(selection: ImportSelection, parsed: Readback) {
  if (selection.adapter !== parsed.source.format || parsed.items.some((item, i) => item.position !== i)) {
    throw new ImportInventoryError("invalid_inventory");
  }
  const { book_id, ...scope } = selection;
  const admission = validateAdmission({ ...scope, source_hash: parsed.source.sha256,
    items: parsed.items.map(item => projectItem(item, parsed.source.format)),
  }).input;
  const rows: ProposalRow[] = parsed.items.map((item, i) => ({
    ordinal: i + 1,
    disposition: book_id === null ? "kept_unmapped" : "mapped",
    proposed_destination: destinations[item.role],
    authority: item.role === "heading" ? "none" : "draft_only",
    reason: book_id === null ? "book_not_selected" : null,
  }));
  const mapped = book_id === null ? 0 : rows.length;
  const counts: ParsedCounts = { source_items: rows.length, mapped,
    kept_unmapped: rows.length - mapped, source_rejections: 0 };
  return { admission, book_id, document_title: parsed.documentTitle, rows, counts };
}

/** Witnesses from the owner query arrive in C order; do not let them pool source ordinals. */
export function findDuplicateClues(items: readonly ImportItem[], existing: readonly PriorClue[]): DuplicateGroup[] {
  const groups = new Map<string, DuplicateGroup>();
  for (const [i, item] of items.entries()) {
    let group = groups.get(item.fingerprint);
    if (!group) {
      group = { fingerprint: item.fingerprint, incoming_ordinals: [], prior: [] };
      groups.set(item.fingerprint, group);
    }
    group.incoming_ordinals.push(i + 1);
  }
  const seen = new Map<string, Set<string>>();
  for (const row of existing) {
    const group = groups.get(row.fingerprint);
    if (!group) continue;
    let keys = seen.get(row.fingerprint);
    if (!keys) { keys = new Set(); seen.set(row.fingerprint, keys); }
    const key = JSON.stringify([row.source_id, row.path]);
    if (keys.has(key)) continue;
    keys.add(key);
    group.prior.push({ source_id: row.source_id, path: row.path });
  }
  return [...groups.values()].filter(group => group.incoming_ordinals.length > 1 || group.prior.length > 0);
}
