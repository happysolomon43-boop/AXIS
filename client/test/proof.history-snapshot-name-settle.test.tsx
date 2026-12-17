import { act, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { reply } from "./d06.fixtures";
import { historyPath } from "./historyFixtures";
import { eligible, historyNamed, namePath } from "./namedCutFixtures";
import { label, mount, namedFixture, refusal, settlementCalls, success } from "./historyNameSettleFixtures";

test("AXB-0459 isolated proof: refusal never decorates; one explicitly corrected native submit does", async () => {
  const ui = mount((_,i)=>reply(i<2 ? historyNamed : namedFixture()),(_,i)=>i===0 ? refusal : success);
  await ui.ready();
  const intact = ui.unrelated(), invalid = "x".repeat(201);
  ui.open(); ui.edit(invalid); ui.submit();
  await waitFor(()=>expect(ui.part("snapshot-name-failure")).toHaveTextContent("Use a valid name of at most 200 characters."));
  expect({markers:ui.markers().length,hasSavedName:!!ui.part("snapshot-name",ui.row()),editable:!ui.input().readOnly,
    invalid:ui.input().getAttribute("aria-invalid")==="true",calls:ui.calls()})
    .toEqual({markers:0,hasSavedName:false,editable:true,invalid:true,calls:settlementCalls});
  expect(ui.status()).toBe("");
  expect(ui.input()).toHaveValue(invalid);
  ui.edit(label); ui.submit();
  await waitFor(()=>expect(ui.status()).toBe("Snapshot named."));
  await act(async()=>{});
  expect({markers:ui.markers().length,markerVersion:ui.markers()[0],status:ui.status(),form:ui.z().form,posts:ui.posts().length,unrelatedRowIntact:intact()})
    .toEqual({markers:1,markerVersion:eligible.id,status:"Snapshot named.",form:false,posts:2,unrelatedRowIntact:true});
  expect(ui.posts().map(c=>(c.body as {name:string}).name)).toEqual([invalid,label]);
  expect(ui.calls()).toEqual([...settlementCalls,["POST",namePath],["GET",historyPath]]);
  ui.unmount();
});
