import { describe, expect, it, vi } from "vitest";
import { editorDraftBody } from "../src/api/endpoints";
import { createDeviceDraftEpisode } from "../src/draft/deviceDraftEpisode";
import { deviceDraftBody, validDeviceRecord, type DeviceDraftRecord, type DeviceDraftScope } from "../src/draft/deviceDraftRecord";

const scope: DeviceDraftScope = ["https://axis.example/api", "usr_aa", "bk_000000000001", "ch_000000000001"];
const episode = "11111111-1111-4111-8111-111111111111";
const base = "ver_000000000001";
const body = (text: string, paragraph = text) => JSON.stringify(editorDraftBody(text, base, 4,
  [{ kind: "paragraph", text: paragraph, paragraph_id: "b_000000000001" }], []));
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

describe("D42 device record", () => {
  it("retains exact CRLF and paragraph identities only for the exact actor, endpoint, Book and chapter", () => {
    const record: DeviceDraftRecord = {
      schema: 1, key: [...scope, episode], scope, episode, sequence: 1, keptAt: 1234, body: body("A\r\nB 🦋", "A\nB 🦋"),
    };
    expect(validDeviceRecord(record, scope)).toBe(true);
    expect(deviceDraftBody(record.body)?.content).toBe("A\r\nB 🦋");
    expect(validDeviceRecord(record, [scope[0], "usr_bb", scope[2], scope[3]])).toBe(false);
    expect(validDeviceRecord(record, ["https://other.example", scope[1], scope[2], scope[3]])).toBe(false);
    expect(validDeviceRecord(record, [scope[0], scope[1], "bk_000000000002", scope[3]])).toBe(false);
    expect(validDeviceRecord(record, [...scope.slice(0, 3), "ch_000000000002"] as DeviceDraftScope)).toBe(false);
    expect(validDeviceRecord({ ...record, key: [...scope, "invalid"] }, scope)).toBe(false);
    expect(validDeviceRecord({ ...record, sequence: 0 }, scope)).toBe(false);
    expect(deviceDraftBody(body("not an empty manuscript", ""))).toBeNull();
    expect(deviceDraftBody(body("\ud800"))).toBeNull();
    expect(deviceDraftBody(record.body + " ")).toBeNull();
  });

  it("keeps neither an uncommitted put nor an older receipt for a different latest body", async () => {
    const open = deferred<{ status: "ok"; value: "kept" }>();
    const next = deferred<{ status: "unavailable" }>();
    const put = vi.fn().mockReturnValueOnce(open.promise).mockReturnValueOnce(next.promise);
    const state = createDeviceDraftEpisode(scope, () => {}, { put, eraseExact: vi.fn() });
    state.stage(body("A")); state.stage(body("B"));
    expect(state.kept(body("A"))).toBe(false);
    expect(state.kept(body("B"))).toBe(false);
    open.resolve({ status: "ok", value: "kept" }); await flush();
    expect(put.mock.calls[1]![0].sequence).toBe(2);
    expect(state.kept(body("B"))).toBe(false);
    next.resolve({ status: "unavailable" }); await flush();
    expect(state.kept(body("B"))).toBe(false);
  });

  it("binds late proof to its original episode and sequence, not newer even if text returns", async () => {
    const first = deferred<{ status: "ok"; value: "kept" }>();
    const put = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ status: "ok", value: "kept" });
    const eraseExact = vi.fn().mockResolvedValue({ status: "ok", value: true });
    const a = createDeviceDraftEpisode(scope, () => {}, { put, eraseExact });
    a.stage(body("A"));
    const ticket = a.ticket(body("A"));
    a.stage(body("B")); a.stage(body("A"));
    const b = createDeviceDraftEpisode(scope, () => {}, { put, eraseExact });
    b.stage(body("B"));
    ticket?.();
    first.resolve({ status: "ok", value: "kept" });
    await flush();
    const deletes = eraseExact.mock.calls.map(([record]) => record);
    expect(deletes.every(record => record.sequence === 1 && record.episode === put.mock.calls[0]![0].episode)).toBe(true);
    expect(put.mock.calls[1]![0].episode).not.toBe(put.mock.calls[0]![0].episode);
    expect(a.kept(body("A"))).toBe(true);
    expect(b.kept(body("B"))).toBe(true);
  });
});
