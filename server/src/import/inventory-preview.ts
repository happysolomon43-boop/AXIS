import type { Pool } from "pg";
import { readOnlyTransaction, transaction } from "../db/transaction.js";
import { actorPattern, ImportInventoryError, seriesIdPattern, validateAdmission } from "./inventory-contract.js";
import {
  findDuplicateClues, mapTransferInventory, type ImportSelection, type InspectionMapped, type PriorClue,
} from "./inventory-mapping.js";
import { readTransferSource, type TransferReadError } from "./transfer-read.js";

type Refusal = "import_not_found" | "invalid_selection" | "source_unsupported" | "source_rejected" |
  "representation_refused" | "comparison_refused";
type Refused = {
  status: "refused";
  reason: Refusal;
  parser_code: TransferReadError | null;
  counts: { source_items: null; mapped: 0; kept_unmapped: 0; source_rejections: 1 };
};
const refusal = (reason: Refusal, parser_code: TransferReadError | null = null): Refused => ({
  status: "refused", reason, parser_code,
  counts: { source_items: null, mapped: 0, kept_unmapped: 0, source_rejections: 1 },
});
const bookIdPattern = /^bk_[0-9a-f]{12}$(?![\s\S])/u;
const maxPriorRows = 4096;

function selectionOrRefusal(value: unknown, seriesId: string): ImportSelection | Refused {
  if (value === null || typeof value !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== 5) return refusal("invalid_selection");
  const names = ["series_id", "adapter", "project_kind", "project_id", "book_id"] as const;
  const projected: Partial<Record<typeof names[number], unknown>> = {};
  for (const key of names) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !("value" in d)) return refusal("invalid_selection");
    projected[key] = d.value;
  }
  const { book_id, adapter, project_kind, project_id } = projected;
  if (!(book_id === null || (typeof book_id === "string" && bookIdPattern.test(book_id)))) {
    return refusal("import_not_found");
  }
  try {
    // Reuse D39's exact admission authority and lexical bounds instead of duplicating them.
    const { input } = validateAdmission({ series_id: seriesId, adapter, project_kind, project_id,
      source_hash: "0".repeat(64), items: [],
    });
    const { series_id, adapter: admittedAdapter, project_kind: kind, project_id: id } = input;
    return { series_id, adapter: admittedAdapter, project_kind: kind, project_id: id, book_id };
  } catch (err) {
    if (err instanceof ImportInventoryError) return refusal("invalid_selection");
    throw err;
  }
}

/** Private, read-only fixture-backed mapping. This method never stages a run or opens a route. */
export async function inspectTransferInventory(pool: Pool, actor: string, selection: unknown,
  bytes: Uint8Array): Promise<InspectionMapped | Refused> {
  const seriesId = selection !== null && typeof selection === "object" ?
    Object.getOwnPropertyDescriptor(selection, "series_id")?.value : undefined;
  if (typeof seriesId !== "string" || !seriesIdPattern.test(seriesId) ||
      typeof actor !== "string" || !actorPattern.test(actor)) return refusal("import_not_found");
  return transaction(pool, readOnlyTransaction, async client => {
    const owner = await client.query("SELECT 1 FROM series WHERE id=$1 AND owner_id=$2", [seriesId, actor]);
    if (owner.rowCount !== 1) return refusal("import_not_found");
    const input = selectionOrRefusal(selection, seriesId);
    if ("status" in input) return input;
    if (input.book_id !== null) {
      const book = await client.query("SELECT 1 FROM books WHERE id=$1 AND series_id=$2",
        [input.book_id, seriesId]);
      if (book.rowCount !== 1) return refusal("import_not_found");
    }
    const parsed = await readTransferSource({ format: input.adapter, bytes });
    if (!parsed.ok) {
      return refusal(parsed.code === "UNSUPPORTED_SOURCE" ? "source_unsupported" : "source_rejected", parsed.code);
    }
    let mapped: ReturnType<typeof mapTransferInventory>;
    try {
      mapped = mapTransferInventory(input, parsed);
    } catch (err) {
      if (err instanceof ImportInventoryError) return refusal("representation_refused");
      throw err;
    }
    const hashes = [...new Set(mapped.admission.items.map(i => i.fingerprint))];
    // Limit the raw comparison, independent of the number of distinct witnesses.
    const existing = hashes.length ? (await client.query<PriorClue>(
      `SELECT i.fingerprint,i.source_id,i.path
       FROM import_items i JOIN import_runs r ON r.id=i.run_id AND r.series_id=i.series_id
       WHERE i.series_id=$1 AND r.adapter=$2 AND r.project_kind=$3 AND r.project_id=$4
         AND i.fingerprint=ANY($5::text[])
       ORDER BY i.fingerprint COLLATE "C", i.source_id COLLATE "C" NULLS FIRST,
                i.path COLLATE "C" NULLS FIRST LIMIT $6`,
      [seriesId, input.adapter, input.project_kind, input.project_id, hashes, maxPriorRows + 1])).rows : [];
    if (existing.length > maxPriorRows) return refusal("comparison_refused");
    return { status: "mapped", ...mapped, duplicate_groups: findDuplicateClues(mapped.admission.items, existing) };
  });
}
