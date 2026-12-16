import { createHash } from "node:crypto";

const kinds = ["manuscript", "structure", "entity", "event", "plan", "research", "annotation",
  "version", "discard", "other"] as const;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ImportItem = {
  source_id: string | null;
  kind: typeof kinds[number];
  path: string | null;
  fingerprint: string;
  labels: string[];
  links: string[];
  anchor: { [key: string]: Json } | null;
  payload: Json;
};
export type Admission = {
  series_id: string; adapter: "docx" | "epub"; project_kind: "source" | "assigned";
  project_id: string; source_hash: string; items: ImportItem[];
};
export type ImportInventory = Admission & { run_id: string; inventory_sha256: string; status: "planned" };
export class ImportInventoryError extends Error {
  constructor(readonly code: "invalid_inventory" | "import_not_found" | "import_replay_conflict") {
    super(code);
  }
}

export const seriesIdPattern = /^ser_[0-9a-f]{12}$(?![\s\S])/u;
export const actorPattern = /^usr_[a-z0-9]{2,32}$(?![\s\S])/u;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/u;
const hashPattern = /^[0-9a-f]{64}$(?![\s\S])/u;
const zeroOrSurrogate = /[\u0000\ud800-\udfff]/u;
const maxBytes = 1_048_576;

function requireInventory(value: unknown): asserts value {
  if (!value) throw new ImportInventoryError("invalid_inventory");
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function exact(value: unknown, names: string[]): asserts value is Record<string, unknown> {
  requireInventory(plain(value) && Reflect.ownKeys(value).length === names.length);
  for (const key of names) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    requireInventory(descriptor?.enumerable && "value" in descriptor);
  }
}

function opaque(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    !zeroOrSurrogate.test(value) && Buffer.byteLength(value) <= 1024;
}

/** JSON semantics without invoking toJSON, getters, prototypes, or arbitrary serialization hooks. */
export function canonicalInventory(value: unknown): { canonical: string; digest: string; items: ImportItem[] } {
  const parts: string[] = [];
  let bytes = 0;
  const stack = new Set<object>();
  function put(piece: string) {
    bytes += Buffer.byteLength(piece);
    requireInventory(bytes <= maxBytes);
    parts.push(piece);
  }
  function string(s: string) {
    requireInventory(s.length <= maxBytes && !zeroOrSurrogate.test(s));
    put(JSON.stringify(s));
  }
  function visit(v: unknown, depth: number): void {
    requireInventory(depth <= 48);
    if (v === null || typeof v === "boolean") { put(JSON.stringify(v)); return; }
    if (typeof v === "string") { string(v); return; }
    if (typeof v === "number") {
      requireInventory(Number.isFinite(v)); put(JSON.stringify(v)); return;
    }
    requireInventory(typeof v === "object" && !stack.has(v));
    stack.add(v);
    if (Array.isArray(v)) {
      requireInventory(Object.getPrototypeOf(v) === Array.prototype && v.length <= maxBytes &&
        Reflect.ownKeys(v).length === v.length + 1);
      put("[");
      for (let i = 0; i < v.length; i++) {
        if (i) put(",");
        const d = Object.getOwnPropertyDescriptor(v, i);
        requireInventory(d?.enumerable && "value" in d);
        visit(d.value, depth + 1);
      }
      put("]");
    } else {
      requireInventory(plain(v));
      const keys = Reflect.ownKeys(v);
      requireInventory(keys.length <= maxBytes && keys.every(k => typeof k === "string"));
      put("{");
      for (const [i, key] of keys.sort().entries()) {
        if (i) put(",");
        const d = Object.getOwnPropertyDescriptor(v, key);
        requireInventory(d?.enumerable && "value" in d);
        string(key); put(":"); visit(d.value, depth + 1);
      }
      put("}");
    }
    stack.delete(v);
  }
  requireInventory(Array.isArray(value) && value.length <= 256);
  visit(value, 0);
  const canonical = parts.join("");
  const items: unknown[] = JSON.parse(canonical);
  for (const item of items) {
    exact(item, ["source_id", "kind", "path", "fingerprint", "labels", "links", "anchor", "payload"]);
    requireInventory(item.source_id === null || opaque(item.source_id));
    requireInventory(item.path === null || opaque(item.path));
    requireInventory(typeof item.kind === "string" && (kinds as readonly string[]).includes(item.kind));
    requireInventory(typeof item.fingerprint === "string" && hashPattern.test(item.fingerprint));
    requireInventory(item.anchor === null || plain(item.anchor));
    for (const list of [item.labels, item.links]) {
      requireInventory(Array.isArray(list) && list.length <= 256 && list.every(opaque));
    }
  }
  return { canonical, digest: createHash("sha256").update(canonical).digest("hex"), items: items as ImportItem[] };
}

export function validateAdmission(value: unknown) {
  exact(value, ["series_id", "adapter", "project_kind", "project_id", "source_hash", "items"]);
  const { series_id, adapter, project_kind, project_id, source_hash, items } = value;
  requireInventory(typeof series_id === "string" && seriesIdPattern.test(series_id));
  requireInventory(adapter === "docx" || adapter === "epub");
  requireInventory(project_kind === "source" || project_kind === "assigned");
  requireInventory(opaque(project_id) && (project_kind === "source" || uuidPattern.test(project_id)));
  requireInventory(typeof source_hash === "string" && hashPattern.test(source_hash));
  const frozen = canonicalInventory(items);
  const input: Admission = { series_id, adapter, project_kind, project_id, source_hash, items: frozen.items };
  return { input, digest: frozen.digest, canonical: frozen.canonical };
}
