import { sameDeviceRecord, type DeviceDraftRecord, type DeviceDraftScope } from "./deviceDraftRecord";
import { deviceDraftStore } from "./deviceDraftStore";

type Store = Pick<typeof deviceDraftStore, "put" | "eraseExact">;
type Entry = { record: DeviceDraftRecord; acknowledged: boolean };

export function createDeviceDraftEpisode(scope: DeviceDraftScope, onChange: () => void, store: Store = deviceDraftStore) {
  let episode: string | undefined;
  let sequence = 0;
  let latest: Entry | null = null;
  let queued: Entry | null = null;
  let running = false;
  let committed: DeviceDraftRecord | null = null;
  let active = true;

  const notify = () => { if (active) onChange(); };
  const erase = (record: DeviceDraftRecord) => {
    void store.eraseExact(record).then(notify, notify);
  };

  async function drain() {
    if (running || !active) return;
    running = true;
    try {
      while (active && queued !== null) {
        const entry: Entry = queued;
        queued = null;
        if (entry.acknowledged) continue;
        const receipt = await store.put(entry.record).catch(() => ({ status: "unavailable" } as const));
        if (receipt.status === "ok" && receipt.value === "kept") {
          if (entry.acknowledged) erase(entry.record);
          else committed = entry.record;
        }
        notify();
      }
    } finally {
      running = false;
    }
  }

  return {
    stage(body: string) {
      if (!active || latest?.record.body === body || sequence === Number.MAX_SAFE_INTEGER) return;
      try { episode ??= crypto.randomUUID(); } catch { latest = null; notify(); return; }
      const record: DeviceDraftRecord = {
        schema: 1, key: [...scope, episode], scope, episode,
        sequence: ++sequence, keptAt: Date.now(), body,
      };
      latest = { record, acknowledged: false };
      queued = latest;
      notify();
      void drain();
    },
    // Capture the entry before a guarded server attempt, never infer from a later
    // candidate even if its body matches again.
    ticket(body: string): (() => void) | null {
      const entry = latest;
      if (!active || entry === null || entry.record.body !== body) return null;
      return () => {
        if (entry.acknowledged) return;
        entry.acknowledged = true;
        if (committed !== null && sameDeviceRecord(committed, entry.record)) committed = null;
        erase(entry.record);
        notify();
      };
    },
    kept(body: string): boolean {
      return active && latest !== null && !latest.acknowledged && committed !== null &&
        latest.record.body === body && sameDeviceRecord(latest.record, committed);
    },
    owns(record: DeviceDraftRecord) { return active && record.episode === episode; },
    dispose() { active = false; queued = null; },
  };
}
