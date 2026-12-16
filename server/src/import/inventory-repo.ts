import type { Pool, PoolClient } from "pg";
import { readOnlyTransaction, transaction } from "../db/transaction.js";
import { actorPattern, canonicalInventory, ImportInventoryError, seriesIdPattern, uuidPattern, validateAdmission,
  type ImportInventory, type ImportItem } from "./inventory-contract.js";

const notFound = () => new ImportInventoryError("import_not_found");
const conflict = () => new ImportInventoryError("import_replay_conflict");
type Row = Omit<ImportInventory, "items">;
const fields = "r.id AS run_id, r.series_id, r.adapter, r.project_kind, r.project_id, r.source_hash, r.inventory_sha256, r.status";

async function readPersisted(client: PoolClient, row: Row) {
  if (row.status !== "planned") throw conflict();
  const { rows } = await client.query<ImportItem & { ordinal: number }>(
    `SELECT ordinal,source_id,kind,path,fingerprint,labels,links,anchor,payload
     FROM import_items WHERE run_id=$1 AND series_id=$2 ORDER BY ordinal`, [row.run_id, row.series_id]);
  if (!rows.every((item, i) => item.ordinal === i + 1)) throw conflict();
  const items = rows.map(({ ordinal: _ordinal, ...item }) => item);
  try {
    const proof = canonicalInventory(items);
    if (proof.digest !== row.inventory_sha256) throw conflict();
    const receipt: ImportInventory = { ...row, items: proof.items };
    return { receipt, canonical: proof.canonical };
  } catch (err) {
    if (err instanceof ImportInventoryError) throw conflict();
    throw err;
  }
}

export async function stageImportInventory(pool: Pool, actor: string, input: unknown): Promise<ImportInventory> {
  const seriesId = input !== null && typeof input === "object" ?
    Object.getOwnPropertyDescriptor(input, "series_id")?.value : undefined;
  if (typeof seriesId !== "string" || !seriesIdPattern.test(seriesId) || !actorPattern.test(actor)) throw notFound();

  return transaction(pool, "BEGIN", async client => {
    const owner = await client.query("SELECT id FROM series WHERE id=$1 AND owner_id=$2 FOR SHARE", [seriesId, actor]);
    if (owner.rowCount !== 1) throw notFound();
    const admitted = validateAdmission(input);
    const source = admitted.input;
    if (source.series_id !== seriesId) throw new ImportInventoryError("invalid_inventory");
    const scope = [seriesId, source.adapter, source.project_kind, source.project_id, source.source_hash];
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO import_runs (series_id,adapter,project_kind,project_id,source_hash,inventory_sha256)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (series_id,adapter,project_kind,project_id,source_hash) DO NOTHING RETURNING id`,
      [...scope, admitted.digest]);
    // New statement, not a sibling CTE: it can see the winning READ COMMITTED transaction.
    const { rows: [row] } = await client.query<Row>(
      `SELECT ${fields} FROM import_runs r JOIN series s ON s.id=r.series_id
       WHERE r.series_id=$1 AND r.adapter=$2 AND r.project_kind=$3 AND r.project_id=$4 AND r.source_hash=$5
         AND s.owner_id=$6 FOR UPDATE OF r`, [...scope, actor]);
    if (!row || row.inventory_sha256 !== admitted.digest) throw conflict();
    if (inserted.rows[0]) {
      await client.query(
        `INSERT INTO import_items(run_id,series_id,ordinal,source_id,kind,path,fingerprint,labels,links,anchor,payload)
         SELECT $1,$2,ordinality,item->>'source_id',item->>'kind',item->>'path',item->>'fingerprint',
                item->'labels',item->'links',NULLIF(item->'anchor','null'::jsonb),item->'payload'
           FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS items(item,ordinality)
           ORDER BY ordinality`, [row.run_id, seriesId, admitted.canonical]);
    }
    const stored = await readPersisted(client, row);
    if (stored.canonical !== admitted.canonical) throw conflict();
    return stored.receipt;
  });
}

export async function readImportInventory(pool: Pool, actor: string, seriesId: string, runId: string): Promise<ImportInventory> {
  if (!actorPattern.test(actor) || !seriesIdPattern.test(seriesId) || !uuidPattern.test(runId)) throw notFound();
  return transaction(pool, readOnlyTransaction, async client => {
    const { rows: [row] } = await client.query<Row>(
      `SELECT ${fields} FROM import_runs r JOIN series s ON s.id=r.series_id
       WHERE r.series_id=$1 AND r.id=$2 AND s.owner_id=$3`, [seriesId, runId, actor]);
    if (!row) throw notFound();
    return (await readPersisted(client, row)).receipt;
  });
}
