import { act, fireEvent, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { reply } from "./d06.fixtures";
import { deferred } from "./helpers";
import { histA, historyPath, versionPath, versionTextC } from "./historyFixtures";
import { eligible, historyNamed, named } from "./namedCutFixtures";
import { body, live, removal, removed } from "./snapshotLabelFixtures";
import { label, mount, namedFixture, settlementCalls, success } from "./historyNameSettleFixtures";

test("AXB-0458 AC1: filter round-trip never replays and leaves native list order", async () => {
  const ui = mount((_, i) => reply(i===0 ? historyNamed : namedFixture()));
  await ui.activate();
  const counts = [ui.markers().length];
  fireEvent.click(ui.part("snapshot-named")); counts.push(ui.markers().length);
  expect(ui.order()).toEqual([eligible.id,named.id]);
  fireEvent.click(ui.part("snapshot-all")); counts.push(ui.markers().length);
  expect(counts).toEqual([1,0,0]);
  expect(ui.order()).toEqual([eligible.id,named.id,histA.id]);
  fireEvent.click(ui.part("snapshot-all"));
  expect(ui.markers()).toEqual([]);
  expect(ui.calls()).toEqual(settlementCalls);
});

test("AXB-0455 AC3 and AXB-0458 AC2: changed admitted tuple retires before the prior name returns", async () => {
  const ui = mount((_, i) => reply(i===0 ? historyNamed : i===2 ? namedFixture(eligible,"Different label") : namedFixture()));
  await ui.activate();
  const host = ui.part("snapshot-name",ui.row());
  ui.update(1);
  await waitFor(()=>expect(host).toHaveTextContent("Different label"));
  const counts = [ui.markers().length];
  ui.update(2);
  await waitFor(()=>expect(host).toHaveTextContent(label));
  counts.push(ui.markers().length);
  expect(counts).toEqual([0,0]);
  expect(ui.order()).toEqual([eligible.id,named.id,histA.id]);
  expect(ui.calls()).toEqual([...settlementCalls,["GET",historyPath],["GET",historyPath]]);
});

test("AXB-0458 AC3: a stale direct receipt cannot color the replacement Drawer", async () => {
  const post = deferred<ReturnType<typeof reply>>();
  const ui = mount((_, i) => reply(i===0 ? historyNamed : namedFixture()), () => post.promise);
  await ui.ready(); ui.open(); ui.edit(label); ui.submit();
  const oldForm = ui.part("snapshot-name-form");
  ui.update(0,"replacement");
  await waitFor(()=>expect(ui.part("snapshot-name",ui.row())).toHaveTextContent(label));
  expect(oldForm.isConnected).toBe(false);
  const count = ui.calls().length;
  await act(async()=>post.resolve(success));
  expect({markers:ui.markers().length,status:ui.status(),oldSettlementGets:ui.calls().length-count})
    .toEqual({markers:0,status:"",oldSettlementGets:0});
  expect(ui.calls()).toEqual(settlementCalls);
});

test("AXB-0458 AC4: same-filter click preserves the cue; actual accepted matching Remove retires it", async () => {
  const eligiblePath = versionPath(eligible.id);
  const path = eligiblePath+"/snapshot-label";
  const withMarker = {...namedFixture(),versions:namedFixture().versions.map(r=>r.id===eligible.id ? {...r,snapshot_lifecycle:live} : r)};
  const ui = mount((_,i)=>reply(i===0 ? historyNamed : withMarker),success,[
    {method:"GET",path:eligiblePath,reply:reply(versionTextC)},
    {method:"POST",path,reply:reply({...removal,chapter_id:eligible.chapter_id,version_id:eligible.id,snapshot:null,
      snapshot_lifecycle:removed,can_name_snapshot:true})},
  ]);
  await ui.activate();
  const intact = ui.unrelated(), counts = [ui.markers().length];
  fireEvent.click(ui.part("snapshot-all")); counts.push(ui.markers().length);
  expect(ui.calls()).toEqual(settlementCalls);
  fireEvent.click(ui.part("version-open",ui.row()));
  await waitFor(()=>expect(ui.part("snapshot-remove",ui.row())).toBeInTheDocument());
  fireEvent.click(ui.part("snapshot-remove",ui.row()));
  await waitFor(()=>expect(ui.part("snapshot-lifecycle-status")).toHaveTextContent("Snapshot name removed. The saved version is still in History."));
  counts.push(ui.markers().length);
  expect(counts).toEqual([1,1,0]);
  expect(ui.part("snapshot-name",ui.row())).toBeNull();
  expect(intact()).toBe(true);
  expect(ui.calls()).toEqual([...settlementCalls,["GET",eligiblePath],["POST",path]]);
  expect(ui.rawCalls.filter(c=>c.path===path).map(c=>c.body)).toEqual([body]);
});

test("AXB-0455: an ignored stale metadata reply cannot retire the cue on the admitted row", async () => {
  const stale = deferred<ReturnType<typeof reply>>();
  const admitted = deferred<ReturnType<typeof reply>>();
  const ui = mount((_,i)=>i===0 ? reply(historyNamed) : i===1 ? stale.promise : admitted.promise);
  await ui.activate();
  const host = ui.part("snapshot-name",ui.row());
  ui.update(1);
  await waitFor(()=>expect(ui.calls()).toEqual([...settlementCalls,["GET",historyPath]]));
  expect(ui.markers()).toEqual([eligible.id]);
  await act(async()=>admitted.resolve(reply(namedFixture())));
  await act(async()=>stale.resolve(reply(namedFixture(eligible,"Different label"))));
  expect(ui.part("snapshot-name",ui.row())).toBe(host);
  expect(host).toHaveTextContent(label);
  expect(ui.markers()).toEqual([eligible.id]);
});
