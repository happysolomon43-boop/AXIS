import {act} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {undo} from "prosemirror-history";
import {docToEditorDocument} from "../src/editor/model";
import {advance,fakeClock} from "./draftFixtures";
import {deferred} from "./helpers";
import {ack,conflict,mount,restoreClock} from "./lineageFixtures";
import {D0,D1,D2,L0,O,U,T,head,raw,para,select,start,end,gesture,cutRun,moveRun,ClipboardDouble,readLineage} from "./clipboardFixtures";
import {V} from "./d18Fixtures";
test("equal visible text but reordered IDs keeps the exact pair pending",async()=>{
  vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const same=[para("He nodded.",O),para("He nodded.",U)];
  const ui=mount({status:200,body:head(same,1,null)},ack(2));
  try{
    await ui.loaded();fakeClock();const v=ui.view(),data=new ClipboardDouble();
    select(v,start(v,0),end(v,0));gesture(v,"cut",data);select(v,end(v,0));gesture(v,"paste",data);
    const moved=[same[1]!,same[0]!];
    expect(raw(moved)).toBe(raw(same));expect(docToEditorDocument(v.state.doc)).toEqual(moved);
    expect(ui.root).toHaveAttribute("data-autosave","pending");
    expect(ui.part("autosave-dot")).toHaveAttribute("aria-hidden","true");
    expect(ui.calls).toHaveLength(1);expect(ui.changed).toHaveBeenCalledTimes(2);
    await advance(2000);
    expect(ui.calls.map(c=>c.method)).toEqual(["GET","PUT"]);
    expect(ui.calls[1].body).toEqual({content:raw(same),base_version:V,base_revision:1,editor_document:moved,paragraph_lineage:[]});
    expect(ui.root).toHaveAttribute("data-autosave","saved");
  }finally{ui.unmount();restoreClock();}
});
test("cut in flight confirms only the frozen pair; subsequent paste persists exact lineage",async()=>{
  vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const hold=deferred<ReturnType<typeof ack>>();
  const ui=mount({status:200,body:head()},(_,n)=>n===0?hold.promise:ack(3));
  try{
    await ui.loaded();fakeClock();const v=ui.view(),data=cutRun(v);
    expect(ui.root).toHaveAttribute("data-autosave","pending");
    await advance(2000);
    expect(ui.calls[1].body).toEqual({content:raw(D1),base_version:V,base_revision:1,editor_document:D1,paragraph_lineage:[]});
    select(v,end(v,1));gesture(v,"paste",data);const doc=v.state.doc,selection=v.state.selection;
    expect(docToEditorDocument(doc)).toEqual(D2);expect(readLineage(v)).toEqual(L0);
    await act(async()=>hold.resolve(ack(2)));
    expect(ui.root).toHaveAttribute("data-autosave","pending");
    expect(v.state.doc).toBe(doc);expect(v.state.selection.eq(selection)).toBe(true);
    await advance(5000);
    expect(ui.calls[2].body).toEqual({content:raw(D2),base_version:V,base_revision:2,editor_document:D2,paragraph_lineage:L0});
    expect(ui.ready).toHaveBeenCalledTimes(1);expect(ui.root).toHaveAttribute("data-autosave","saved");
    expect(ui.calls.map(c=>c.method)).toEqual(["GET","PUT","PUT"]);
  }finally{ui.unmount();restoreClock();}
});
test.each([true,false])("409 settlement requires exact document and lineage (%s)",async matches=>{
  vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=mount((_,n)=>({status:200,body:n===0?head():head(D2,2,matches?L0:null)}),conflict);
  try{
    await ui.loaded();fakeClock();const v=ui.view();moveRun(v);const doc=v.state.doc,sel=v.state.selection;
    await advance(2000);
    expect(ui.root).toHaveAttribute("data-autosave",matches?"saved":"stopped");
    expect(v.state.doc).toBe(doc);expect(v.state.selection.eq(sel)).toBe(true);expect(v.dom).toHaveFocus();
    expect(readLineage(v)).toEqual(L0);expect(ui.ready).toHaveBeenCalledTimes(1);
    expect(ui.calls.map(c=>c.method)).toEqual(["GET","PUT","GET"]);
  }finally{ui.unmount();restoreClock();}
});
test("all-cut placeholder with equal raw returns to the confirmed pair without PUT",async()=>{
  const Q="dp_00000000-0000-4000-8000-000000000002";
  vi.spyOn(crypto,"randomUUID").mockReturnValueOnce(T).mockReturnValue(Q.slice(3) as ReturnType<Crypto["randomUUID"]>);
  const empty=[para("",O)],served=head(empty,1,null);
  const ui=mount({status:200,body:{...served,draft:{...served.draft!,blocks:[]}}},ack(2));
  try{
    await ui.loaded();fakeClock();const v=ui.view(),data=new ClipboardDouble();
    const {NodeSelection}=await import("prosemirror-state");
    act(()=>v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc,0))));
    gesture(v,"cut",data);expect(docToEditorDocument(v.state.doc)).toEqual([para("",Q)]);
    expect(ui.root).toHaveAttribute("data-autosave","pending");
    expect(data.getData("text/plain")).toBe("");
    select(v,1);gesture(v,"paste",data);
    expect(docToEditorDocument(v.state.doc)).toEqual(empty);expect(ui.root).toHaveAttribute("data-autosave","saved");
    await advance(10000);expect(ui.calls).toHaveLength(1);
  }finally{ui.unmount();restoreClock();}
});
