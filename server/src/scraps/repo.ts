import type { Pool, PoolClient } from "pg";
import { readOnlyTransaction, transaction } from "../db/transaction.js";
import { AppError } from "../errors.js";

export const seriesPattern = /^ser_[0-9a-f]{12}$(?![\s\S])/u;
export const captureIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/u;
export function validText(text: unknown): text is string {
  return typeof text === "string" && text.length <= 12288 && !!text.trim() &&
    !/[\u0000\r\ud800-\udfff]/u.test(text) && Buffer.byteLength(text) <= 12288;
}
export const seriesNotFound = () => new AppError(404, "not_found", "Series not found");
const captureConflict = () => new AppError(409, "conflict", "Capture request already has different text");
type DbRow = { id: string; content: string; created_at: Date; source: "capture"; status: "inbox" };
export type Scrap = Omit<DbRow, "created_at"> & { created_at: string };
const fields = "id::text AS id,content,created_at,source,status";
const receipt = (r: DbRow): Scrap => ({
  id: r.id, content: r.content, created_at: r.created_at.toISOString(), source: r.source, status: r.status,
});

async function owned(client: PoolClient, series: string, actor: string, lock = false) {
  const result = await client.query(lock ?
    "SELECT 1 FROM series WHERE id=$1 AND owner_id=$2 FOR SHARE" :
    "SELECT 1 FROM series WHERE id=$1 AND owner_id=$2", [series, actor]);
  if (result.rowCount !== 1) throw seriesNotFound();
}

export async function listScraps(pool: Pool, series: string, actor: string, before: string | null) {
  return transaction(pool, readOnlyTransaction, async client => {
    await owned(client, series, actor);
    if (before !== null) {
      const row = await client.query("SELECT id FROM scraps WHERE series_id=$1 AND id=$2", [series, before]);
      if (row.rowCount !== 1) throw seriesNotFound();
    }
    const query = before === null ?
      `SELECT ${fields} FROM scraps WHERE series_id=$1 ORDER BY created_at DESC,id DESC LIMIT 31` :
      `SELECT ${fields} FROM scraps WHERE series_id=$1 AND
       (created_at,id) < (SELECT created_at,id FROM scraps WHERE series_id=$1 AND id=$2)
       ORDER BY created_at DESC,id DESC LIMIT 31`;
    const { rows } = await client.query<DbRow>(query, before === null ? [series] : [series, before]);
    const items = rows.slice(0,30).map(receipt);
    return { items, next_before: rows.length > 30 ? items[29]!.id : null };
  });
}

export async function captureScrap(pool: Pool, series: string, actor: string, id: string, text: string) {
  return transaction(pool, "BEGIN", async client => {
    await owned(client, series, actor, true);
    const inserted = await client.query(
      `INSERT INTO scraps(series_id,id,captured_by,content) VALUES($1,$2,$3,$4)
       ON CONFLICT(series_id,id) DO NOTHING RETURNING id`, [series,id,actor,text]);
    const found = await client.query<DbRow & { captured_by: string }>(
      `SELECT ${fields},captured_by FROM scraps WHERE series_id=$1 AND id=$2`, [series,id]);
    const r = found.rows[0];
    if (!r || r.content !== text || r.captured_by !== actor) throw captureConflict();
    return { created: inserted.rowCount === 1, item: receipt(r) };
  });
}
