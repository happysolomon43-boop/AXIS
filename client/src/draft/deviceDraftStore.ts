import { sameDeviceRecord, validDeviceRecord, type DeviceDraftRecord, type DeviceDraftScope } from "./deviceDraftRecord";

const name = "axis-device-draft-v1";
const storeName = "drafts";
const scopeIndex = "byScope";
const maxEpisodes = 8;
type Result<T> = { status: "ok"; value: T } | { status: "unavailable" };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    let blocked = false;
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(storeName, { keyPath: "key" });
      store.createIndex(scopeIndex, "scope", { unique: false });
    };
    req.onblocked = () => { blocked = true; reject(); };
    req.onerror = () => reject();
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

async function operation<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, result: (v: T) => void) => void): Promise<Result<T>> {
  let db: IDBDatabase | undefined;
  try {
    db = await open();
    return await new Promise<Result<T>>(resolve => {
      const tx = db!.transaction(storeName, mode);
      let result: Result<T> = { status: "unavailable" };
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => resolve({ status: "unavailable" });
      work(tx.objectStore(storeName), value => { result = { status: "ok", value }; });
    });
  } catch {
    return { status: "unavailable" };
  } finally {
    db?.close();
  }
}

export const deviceDraftStore = {
  put(record: DeviceDraftRecord) {
    if (!validDeviceRecord(record, record.scope)) return Promise.resolve({ status: "unavailable" } as const);
    return operation<"kept" | "full" | "stale">("readwrite", (store, setResult) => {
      const prior = store.get(record.key);
      const keep = () => { store.put(record).onsuccess = () => setResult("kept"); };
      prior.onsuccess = () => {
        if (prior.result !== undefined) {
          if (!validDeviceRecord(prior.result, record.scope) || prior.result.sequence >= record.sequence) {
            setResult("stale"); return;
          }
          keep(); return;
        }
        const count = store.index(scopeIndex).count(record.scope);
        count.onsuccess = () => count.result >= maxEpisodes ? setResult("full") : keep();
      };
    });
  },
  list(scope: DeviceDraftScope) {
    return operation<{ records: DeviceDraftRecord[]; damaged: boolean }>("readonly", (store, setResult) => {
      const results = store.index(scopeIndex).getAll(scope, maxEpisodes + 1);
      results.onsuccess = () => {
        const records = results.result.filter(value => validDeviceRecord(value, scope));
        records.sort((a, b) => b.keptAt - a.keptAt || (a.episode < b.episode ? -1 : a.episode > b.episode ? 1 : 0));
        setResult({ records: records.slice(0, maxEpisodes), damaged: records.length !== results.result.length || records.length > maxEpisodes });
      };
    });
  },
  eraseExact(record: DeviceDraftRecord) {
    return operation<boolean>("readwrite", (store, setResult) => {
      const row = store.get(record.key);
      row.onsuccess = () => {
        if (!validDeviceRecord(row.result, record.scope) || !sameDeviceRecord(row.result, record)) {
          setResult(false); return;
        }
        store.delete(record.key).onsuccess = () => setResult(true);
      };
    });
  },
};
