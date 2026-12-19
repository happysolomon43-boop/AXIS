import {act,render,fireEvent} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {undo,redo,undoDepth} from "prosemirror-history";
import type {EditorView} from "prosemirror-view";
import type {EditorDocument,ParagraphLineageRecord} from "../src/api/types";
import {Editor} from "../src/editor/Editor";
import {docToEditorDocument} from "../src/editor/model";
import {COPY_MIME,CUT_MIME} from "../src/editor/paragraphClipboard";
import {mount,restoreClock} from "./lineageFixtures";
import {ClipboardDouble,gesture,cutRun,select,start,end,D0,D1,D2,L0,O,P,Q,R,T,T2,head} from "./clipboardFixtures";
function direct(document:EditorDocument=D0,lineage:ParagraphLineageRecord[]=L0){
  let view!:EditorView,read!:()=>ParagraphLineageRecord[];
  const changed=vi.fn(),failed=vi.fn();
  const allocate=vi.fn().mockReturnValueOnce(Q.slice(3)).mockReturnValueOnce(R.slice(3));
  const options={mode:"draft" as const,allocateUuid:allocate,restoredParagraphIds:document.map(n=>n.paragraph_id)};
  const ui=render(<Editor blocks={[]} restoredDocument={document} restoredLineage={lineage} draftIdentity={options} editable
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


test("invalid nonce and partial ordinary cut do not publish authority",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue("invalid" as ReturnType<Crypto["randomUUID"]>);
  const ui=direct(),v=ui.view;
  try{
    select(v,start(v,1),end(v,2));const prior=v.state,data=new ClipboardDouble();
    expect(gesture(v,"cut",data).defaultPrevented).toBe(true);
    expect(data.types).toEqual([]);expect(v.state).toBe(prior);
    expect(ui.failed).toHaveBeenCalledTimes(1);expect(ui.changed).not.toHaveBeenCalled();
    expect(v.dom).toHaveFocus();expect(ui.read()).toEqual(L0);
    mint.mockReturnValue(T);
    select(v,start(v,1)+1,end(v,1));
    const ordinary=new ClipboardDouble();gesture(v,"cut",ordinary);
    expect(ordinary.types).not.toContain(CUT_MIME);
    expect(docToEditorDocument(v.state.doc)[1]).toEqual({kind:"paragraph",text:"R",paragraph_id:O});
    expect(ui.changed).toHaveBeenCalledTimes(1);
  }finally{ui.unmount();mint.mockRestore();}
});

test.each(["wrong case","malformed","missing MIME","missing plain","hostile HTML","interior","range"] as const)
("mounted fallback for %s cannot restore the cut identities",reason=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=direct(),v=ui.view;
  try{
    const actual=cutRun(v),data=new ClipboardDouble();
    if(reason!=="missing plain")data.setData("text/plain",actual.getData("text/plain"));
    data.setData("text/html",reason==="hostile HTML"
      ? '<p data-block-uid="'+O+'" block_uid="'+O+'">River.</p><p data-block-uid="'+P+'">Mere.</p>'
      : actual.getData("text/html"));
    if(reason!=="missing MIME")data.setData(CUT_MIME,reason==="wrong case"
      ? actual.getData(CUT_MIME).toUpperCase()
      : reason==="malformed"?"axis-cut-v1:bad"
      : reason==="hostile HTML"?"axis-cut-v1:"+T2:actual.getData(CUT_MIME));
    if(reason==="interior")select(v,start(v,0)+1);
    else if(reason==="range")select(v,start(v,0),start(v,0)+1);
    else select(v,start(v,0));
    gesture(v,"paste",data);
    const document=docToEditorDocument(v.state.doc),ids=document.map(n=>n.paragraph_id);
    expect(ids).not.toContain(O);expect(ids).not.toContain(P);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ui.allocate).toHaveBeenCalled();expect(ui.failed).not.toHaveBeenCalled();
    expect(ui.read()).toEqual([]);expect(ui.changed).toHaveBeenCalledTimes(2);
  }finally{ui.unmount();mint.mockRestore();}
});

test("foreign and destroyed mounted authority never transfers with a clipboard",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const source=direct();const data=cutRun(source.view),old=source.view.state;
  source.unmount();
  try{
    gesture(source.view,"paste",data);
    expect(source.view.state).toBe(old);expect(source.changed).toHaveBeenCalledTimes(1);
    const reopened=direct(D1,[]);
    try{
      select(reopened.view,start(reopened.view,0));gesture(reopened.view,"paste",data);
      const ids=docToEditorDocument(reopened.view.state.doc).map(n=>n.paragraph_id);
      expect(ids).not.toContain(O);expect(ids).not.toContain(P);
      expect(reopened.allocate).toHaveBeenCalled();expect(reopened.changed).toHaveBeenCalledTimes(1);
    }finally{reopened.unmount();}
  }finally{mint.mockRestore();}
});

test("a plain shortcut canceled by keyup, unrelated key or blur does not consume valid evidence",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  try{
    for(const endOverride of ["keyup","unrelated","blur"]){
      const ui=direct(),v=ui.view;
      try{
        const data=cutRun(v);select(v,end(v,1));
        fireEvent.keyDown(v.dom,{key:"V",code:"KeyV",ctrlKey:true,shiftKey:true});
        if(endOverride==="keyup")fireEvent.keyUp(v.dom,{key:"V",code:"KeyV"});
        if(endOverride==="unrelated")fireEvent.keyDown(v.dom,{key:"ArrowRight",code:"ArrowRight"});
        if(endOverride==="blur"){act(()=>v.dom.blur());act(()=>v.focus());}
        select(v,end(v,1));gesture(v,"paste",data);
        expect(docToEditorDocument(v.state.doc)).toEqual(D2);expect(ui.read()).toEqual(L0);
        expect(ui.allocate).not.toHaveBeenCalled();
      }finally{ui.unmount();}
    }
  }finally{mint.mockRestore();}
});

test("single whole paragraph COPY preserves source, and Undo/Redo carries the new private provenance",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=direct(),v=ui.view;
  try{
    const data=new ClipboardDouble();
    select(v,start(v,1),end(v,1));
    expect(gesture(v,"copy",data).defaultPrevented).toBe(true);
    expect(data.getData(COPY_MIME)).toBe("axis-copy-v1:"+T);
    expect(data.getData(CUT_MIME)).toBe("");
    expect(data.getData("text/html")).not.toContain(O);
    expect(ui.changed).not.toHaveBeenCalled();
    expect(docToEditorDocument(v.state.doc)).toEqual(D0);
    data.setData("text/html","<p><strong>Different pasted markup.</strong></p>");
    select(v,end(v,3));expect(gesture(v,"paste",data).defaultPrevented).toBe(true);
    const proof={kind:"copy",old_id:O,new_id:Q};
    expect(docToEditorDocument(v.state.doc)).toEqual([...D0,{kind:"paragraph",text:"River.",paragraph_id:Q}]);
    expect(ui.read()).toEqual([proof,...L0]);
    act(()=>{undo(v.state,v.dispatch);});expect(ui.read()).toEqual(L0);
    act(()=>{redo(v.state,v.dispatch);});expect(ui.read()).toEqual([proof,...L0]);
    select(v,end(v,4));gesture(v,"paste",data);
    expect(ui.read()).toEqual([proof,...L0]);
  }finally{ui.unmount();mint.mockRestore();}
});

test.each(["changed bytes","plain override","source edited","new mount"])("copy cannot assert provenance after %s",mode=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  let ui=direct();
  try{
    const data=new ClipboardDouble();
    select(ui.view,start(ui.view,1),end(ui.view,1));
    gesture(ui.view,"copy",data);
    if(mode==="changed bytes")data.setData("text/plain","changed");
    if(mode==="source edited")act(()=>ui.view.dispatch(ui.view.state.tr.insertText("!",end(ui.view,1))));
    if(mode==="new mount"){ui.unmount();ui=direct();}
    if(mode==="plain override")fireEvent.keyDown(ui.view.dom,{key:"V",code:"KeyV",ctrlKey:true,shiftKey:true});
    select(ui.view,end(ui.view,3));gesture(ui.view,"paste",data);
    expect(ui.read().every(r=>r.kind!=="copy")).toBe(true);
  }finally{ui.unmount();mint.mockRestore();}
});

function observeAxisCopy(view:EditorView){
  const handlers=view.props.handleDOMEvents;
  const copy=handlers?.copy;
  if(!copy)throw Error("Expected the mounted Draft Copy handler");
  let last:{handled:boolean|void;prevented:boolean;postedPlain:string;postedTicket:string}|undefined;
  act(()=>view.setProps({handleDOMEvents:{...handlers,copy(owner,event){
    const handled=copy(owner,event);
    const postedPlain=ClipboardDouble.prototype.getData.call(event.clipboardData,"text/plain");
    const postedTicket=ClipboardDouble.prototype.getData.call(event.clipboardData,COPY_MIME);
    last={handled,prevented:event.defaultPrevented,postedPlain,postedTicket};
    return handled;
  }}}));
  return ()=>{
    if(!last)throw Error("The mounted Draft Copy handler did not observe the event");
    return last;
  };
}

test.each(["empty","changed","throws"] as const)("native Copy fallback when same-event HTML readback is %s",mode=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValue(T);
  const ui=direct(),v=ui.view;
  try {
    const observe=observeAxisCopy(v);
    const data=new class extends ClipboardDouble {
      override getData(type:string){
        if(type==="text/html"){
          if(mode==="throws")throw Error("same event readback unavailable");
          return mode==="empty"?"":"<p>Different.</p>";
        }
        return super.getData(type);
      }
    };
    select(v,start(v,1),end(v,1));const prior=v.state;
    gesture(v,"copy",data);
    // Check immediately after Axis. ProseMirror's later ordinary handler may prevent native default.
    const attempt=observe();
    expect(attempt).toEqual({handled:false,prevented:false,postedPlain:"River.",postedTicket:"axis-copy-v1:"+T});
    expect(v.state).toBe(prior);expect(ui.read()).toEqual(L0);
    expect(ui.changed).not.toHaveBeenCalled();expect(ui.allocate).not.toHaveBeenCalled();
    expect(ui.failed).not.toHaveBeenCalled();
    const offered=new ClipboardDouble();
    offered.setData("text/plain",attempt.postedPlain);
    offered.setData(COPY_MIME,attempt.postedTicket);
    select(v,end(v,3));gesture(v,"paste",offered);
    expect(ui.read()).toEqual(L0);
    expect(docToEditorDocument(v.state.doc)[1]).toEqual(D0[1]);
  }finally{ui.unmount();mint.mockRestore();}
});

test("an unsuccessful second Copy does not retain the previous Copy episode",()=>{
  const mint=vi.spyOn(crypto,"randomUUID").mockReturnValueOnce(T).mockReturnValue(T2);
  const ui=direct(),v=ui.view;
  try {
    const observe=observeAxisCopy(v);
    const old=new ClipboardDouble();
    select(v,start(v,1),end(v,1));
    expect(gesture(v,"copy",old).defaultPrevented).toBe(true);
    expect(observe().handled).toBe(true);
    const next=new class extends ClipboardDouble {
      override getData(type:string){return type==="text/html"?"<p>Different.</p>":super.getData(type);}
    };
    select(v,start(v,2),end(v,2));
    gesture(v,"copy",next);
    expect(observe()).toEqual({handled:false,prevented:false,postedPlain:"Mere.",postedTicket:"axis-copy-v1:"+T2});
    select(v,end(v,3));gesture(v,"paste",old);
    expect(ui.read()).toEqual(L0);
    expect(docToEditorDocument(v.state.doc)[1]).toEqual(D0[1]);
  }finally{ui.unmount();mint.mockRestore();}
});
