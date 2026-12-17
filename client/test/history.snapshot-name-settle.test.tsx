import { act, fireEvent, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { reply } from "./d06.fixtures";
import { deferred } from "./helpers";
import { histA } from "./historyFixtures";
import { eligible, historyNamed, snapshot } from "./namedCutFixtures";
import { label, mount, namedFixture, refusal, settlementCalls, success } from "./historyNameSettleFixtures";

test("AXB-0454/0455/0456: one direct current receipt marks the exact host across an identical admitted refresh", async () => {
  const post = deferred<ReturnType<typeof reply>>(), get = deferred<ReturnType<typeof reply>>();
  const ui = mount((_, i) => i === 0 ? reply(historyNamed) : get.promise, () => post.promise);
  await ui.ready(); const unrelatedIntact = ui.unrelated();
  ui.open(); ui.edit(label); ui.submit(); ui.submit();
  expect(ui.z()).toEqual({markerRows:[],status:"Naming snapshot…",owner:"snapshot-name-submit",form:true,posts:1});
  await act(async () => post.resolve(success));
  const host = ui.part("snapshot-name",ui.row());
  expect(host).toHaveAttribute("data-name-settle","true");
  expect(ui.part("version-open",ui.row())).toHaveFocus();
  await act(async () => get.resolve(reply(namedFixture())));
  expect({...ui.z(),calls:ui.calls()}).toEqual({markerRows:[eligible.id],status:"Snapshot named.",owner:"version-open",
    form:false,posts:1,calls:settlementCalls});
  expect(ui.part("snapshot-name",ui.row())).toBe(host);
  expect(unrelatedIntact()).toBe(true);
});

test("AXB-0454/0457: unreadable 201 recovers via authoritative read without a cue", async () => {
  const ui = mount((_, i) => reply(i === 0 ? historyNamed : namedFixture()), reply({snapshot:null},201));
  await ui.ready(); ui.open(); ui.edit(label); ui.submit();
  await waitFor(() => expect(ui.status()).toBe("This version is named."));
  const {markerRows,status,form,posts,owner} = ui.z();
  expect({markerRows,status,form,posts,owner}).toEqual({markerRows:[],status:"This version is named.",form:true,posts:1,owner:"snapshot-name-cancel"});
  expect(ui.part("snapshot-name",ui.row())).toHaveTextContent(label);
  expect(ui.input()).toHaveAttribute("readonly");
  expect(ui.part("snapshot-name-submit")).toBeNull();
  expect(ui.calls()).toEqual(settlementCalls);
});

test("AXB-0457: definite name validation refusal retains native editable form, with no cue", async () => {
  const ui = mount(reply(historyNamed), refusal);
  await ui.ready(); ui.open(); ui.edit(label); ui.submit();
  await waitFor(() => expect(ui.part("snapshot-name-failure")).toBeInTheDocument());
  expect({markerRows:ui.markers(),failure:ui.part("snapshot-name-failure").textContent,invalid:ui.input().getAttribute("aria-invalid")==="true",
    readOnly:ui.input().readOnly,posts:ui.posts().length}).toEqual({markerRows:[],failure:"Use a valid name of at most 200 characters.",invalid:true,readOnly:false,posts:1});
  expect(ui.part("snapshot-name",ui.row())).toBeNull();
  expect(ui.calls()).toEqual(settlementCalls);
});

test("AXB-0454 AC3: opening the other eligible native form retires the existing marker", async () => {
  const withVersionOne = (h: typeof historyNamed) => ({...h,versions:h.versions.map(row=>row.id===histA.id
    ? {...row,snapshot:null,can_name_snapshot:true} : row)});
  const ui = mount((_, i) => reply(withVersionOne(i===0 ? historyNamed : namedFixture())));
  await ui.activate();
  const count = ui.calls().length;
  const unrelatedIntact = ui.unrelated();
  ui.open(histA.id);
  expect({markerRows:ui.markers(),status:ui.status(),formVersionText:ui.part("snapshot-name-form").querySelector(".ax-history__snapshot-version")?.textContent,
    additionalCalls:ui.calls().length-count}).toEqual({markerRows:[],status:"",formVersionText:"Version 1",additionalCalls:0});
  expect(ui.input()).toHaveFocus();
  expect(unrelatedIntact()).toBe(true);
});

test("AXB-0454 AC4: a real Named switch preserves the success status and sends nothing", async () => {
  const ui = mount((_, i) => reply(i===0 ? historyNamed : namedFixture()));
  await ui.activate();
  const count = ui.calls().length;
  fireEvent.click(ui.part("snapshot-named"));
  expect({markerRows:ui.markers(),status:ui.status(),form:ui.z().form,additionalCalls:ui.calls().length-count})
    .toEqual({markerRows:[],status:"Snapshot named.",form:false,additionalCalls:0});
});

test("AXB-0454/0455: mismatched direct cut settles by GET without starting a cue", async () => {
  const mismatched = {...snapshot(eligible,label), l_seq:eligible.l_seq+1};
  const ui = mount((_,i)=>reply(i===0 ? historyNamed : namedFixture()),reply({snapshot:mismatched},201));
  await ui.ready(); ui.open(); ui.edit(label); ui.submit();
  await waitFor(()=>expect(ui.status()).toBe("This version is named."));
  expect(ui.markers()).toEqual([]);
  expect(ui.part("snapshot-name",ui.row())).toHaveTextContent(label);
  expect(ui.calls()).toEqual(settlementCalls);
});
