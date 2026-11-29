import {act,render,fireEvent} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {undo,redo,undoDepth} from "prosemirror-history";
import type {EditorView} from "prosemirror-view";
import type {ParagraphLineageRecord} from "../src/api/types";
import {Editor} from "../src/editor/Editor";
import {docToEditorDocument} from "../src/editor/model";
import {CUT_MIME} from "../src/editor/paragraphClipboard";
import {mount,restoreClock} from "./lineageFixtures";
import {ClipboardDouble,gesture,cutRun,select,start,end,D0,D1,D2,L0,O,P,Q,R,T,T2,head} from "./clipboardFixtures";
function direct(){
  let view!:EditorView,read!:()=>ParagraphLineageRecord[];
  const changed=vi.fn(),failed=vi.fn();
  const allocate=vi.fn().mockReturnValueOnce(Q.slice(3)).mockReturnValueOnce(R.slice(3));
  const options={mode:"draft" as const,allocateUuid:allocate,restoredParagraphIds:D0.map(n=>n.paragraph_id)};
  const ui=render(<Editor blocks={[]} restoredDocument={D0} restoredLineage={L0} draftIdentity={options} editable
    onReady={v=>{view=v;}} onLineageReader={r=>{read=r;}} onDocChange={changed} onIdentityFailure={failed}/>);
  act(()=>view.focus());
  return {...ui,view,read,changed,failed,allocate};
}
test("native complete cut/paste, exact envelope, unchanged DOM, lineage and native history",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=direct(),v=ui.view;
  try{
    const a=v.dom.children[0],b=v.dom.children[3],data=cutRun(v);
    expect(data.types).toEqual(["text/plain","text/html",CUT_MIME]);
    expect(data.getData("text/plain")).toBe("River.\n\nMere.");
    expect(data.getData(CUT_MIME)).toBe("axis-cut-v1:"+T);
    expect(data.getData("text/html")).not.toMatch(/(?:block_uid|dp_[0-9a-f-]+|b_[0-9a-f]{12}|axis-cut)/);
    expect(docToEditorDocument(v.state.doc)).toEqual(D1);expect(ui.read()).toEqual([]);
    expect(v.dom.children[0]).toBe(a);expect(v.dom.children[1]).toBe(b);
    expect(ui.changed).toHaveBeenCalledTimes(1);
    select(v,end(v,1));expect(ui.changed).toHaveBeenCalledTimes(1);
    expect(gesture(v,"paste",data).defaultPrevented).toBe(true);
    expect(docToEditorDocument(v.state.doc)).toEqual(D2);expect(ui.read()).toEqual(L0);
    expect(v.dom.children[0]).toBe(a);expect(v.dom.children[1]).toBe(b);
    expect(v.state.selection.from).toBe(end(v,3));expect(v.dom).toHaveFocus();
    expect(ui.changed).toHaveBeenCalledTimes(2);expect(ui.allocate).not.toHaveBeenCalled();
    act(()=>{undo(v.state,v.dispatch);});expect(docToEditorDocument(v.state.doc)).toEqual(D1);
    act(()=>{undo(v.state,v.dispatch);});expect(docToEditorDocument(v.state.doc)).toEqual(D0);expect(ui.read()).toEqual(L0);
    act(()=>{redo(v.state,v.dispatch);redo(v.state,v.dispatch);});expect(docToEditorDocument(v.state.doc)).toEqual(D2);
    expect(ui.read()).toEqual(L0);expect(ui.changed).toHaveBeenCalledTimes(6);expect(undoDepth(v.state)).toBe(2);
  }finally{ui.unmount();mint.mockRestore();}
});
test.each(["copy","edit","history","readonly","plain","tampered","second cut"] as const)("ordinary fallback after %s cannot restore original IDs",reason=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValueOnce(T).mockReturnValue(T2);
  const ui=direct(),v=ui.view;
  try{
    const data=cutRun(v);
    if(reason==="copy"){select(v,start(v,0),end(v,0));gesture(v,"copy",new ClipboardDouble());}
    if(reason==="edit")act(()=>v.dispatch(v.state.tr.insertText("!",end(v,0))));
    if(reason==="history")act(()=>{undo(v.state,v.dispatch);redo(v.state,v.dispatch);});
    if(reason==="readonly"){act(()=>v.setProps({editable:()=>false}));const before=v.state;
      gesture(v,"paste",data);expect(v.state).toBe(before);act(()=>v.setProps({editable:()=>true}));}
    if(reason==="plain")fireEvent.keyDown(v.dom,{key:"V",code:"KeyV",ctrlKey:true,shiftKey:true});
    if(reason==="tampered")data.setData("text/plain","Changed.\n\nMere.");
    if(reason==="second cut"){select(v,start(v,0),end(v,0));gesture(v,"cut",new ClipboardDouble());}
    select(v,start(v,0));gesture(v,"paste",data);
    const ids=docToEditorDocument(v.state.doc).map(n=>n.paragraph_id);
    expect(ids).not.toContain(O);expect(ids).not.toContain(P);expect(ui.allocate).toHaveBeenCalled();
    expect(ui.failed).not.toHaveBeenCalled();
  }finally{ui.unmount();mint.mockRestore();}
});
test.each([false,true])("clipboard write refusal is atomic and draws only inherited failure (%s reduced motion)",async reduce=>{
  vi.stubGlobal("matchMedia",vi.fn((query:string)=>({matches:reduce&&query.includes("prefers-reduced-motion"),media:query,addListener:vi.fn(),removeListener:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn(),dispatchEvent:vi.fn()})));
  vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=mount({status:200,body:head()});
  try{
    await ui.loaded();const v=ui.view(),data=new ClipboardDouble();data.fail=CUT_MIME;
    select(v,start(v,1),end(v,2));const before=v.state;
    expect(gesture(v,"cut",data).defaultPrevented).toBe(true);
    expect(v.state).toBe(before);expect(v.dom).toHaveFocus();expect(ui.calls).toHaveLength(1);
    const line=ui.part("editor-identity-failure")!;
    expect(line).toBe(ui.root.lastElementChild);expect(line.tagName).toBe("P");expect(line).toHaveClass("ax-draft__identity-failure");
    expect(line).toHaveAttribute("role","alert");expect(line).toHaveAttribute("aria-live","polite");expect(line).toHaveAttribute("aria-atomic","true");
    expect(line).not.toHaveAttribute("id");expect(line).not.toHaveAttribute("tabindex");expect(line.children).toHaveLength(0);
    expect(line).toHaveTextContent("The edit could not be applied. Your draft is unchanged.");
    act(()=>v.dispatch(v.state.tr.insertText("!",end(v,0))));
    expect(ui.part("editor-identity-failure")).toBeNull();
  }finally{ui.unmount();restoreClock();}
});
test("selection and focus travel retain the episode",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=direct(),v=ui.view;
  try{const data=cutRun(v);act(()=>v.dom.blur());select(v,end(v,1));act(()=>v.focus());
    gesture(v,"paste",data);expect(docToEditorDocument(v.state.doc)).toEqual(D2);expect(ui.read()).toEqual(L0);
  }finally{ui.unmount();mint.mockRestore();}
});
