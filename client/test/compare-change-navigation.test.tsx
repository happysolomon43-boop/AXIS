import { act, fireEvent, screen, render, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { ComparePage } from "../src/history/ComparePage";
import { chapter, choices, v1, v2, v3, rawV1, rawV2, textPath, ok, text } from "./d20Fixtures";
import { kIds, mountPair, part, recordScrolling, K1, K2, K4, K5, K, kChoices, storedPath, storedReply, source } from "./diffFixtures";
import { deferred, mockApi } from "./helpers";

const position = (page: ParentNode) => part(page,"change-position");
const current = (page: ParentNode) => [...page.querySelectorAll('[data-part="change-run"][aria-current="true"]')];
const opts = {block:"center",inline:"nearest"};
const next = (page: ParentNode) => part(page,"next-change");
const previous = (page: ParentNode) => part(page,"previous-change");
function chord(target: EventTarget, code: string, modifiers: KeyboardEventInit, altGraph=false, prevent=false) {
  const event = new KeyboardEvent("keydown",{code,bubbles:true,cancelable:true,composed:true,...modifiers});
  if(altGraph)Object.defineProperty(event,"getModifierState",{value:(key:string)=>key==="AltGraph"});
  if(prevent)event.preventDefault();
  act(()=>{target.dispatchEvent(event);});
  return event;
}
function assertStep(page: ParentNode, index: number, count=2) {
  expect(position(page).textContent).toBe("Change "+(index+1)+" of "+count);
  expect(position(page)).toHaveAttribute("role","status");
  expect(page.querySelectorAll('[role="status"]')).toHaveLength(1);
  const matching = [...page.querySelectorAll('[data-part="change-run"][data-change="'+index+'"]')];
  expect(current(page)).toEqual(matching);
  expect([...page.querySelectorAll('[aria-current]')]).toEqual(matching);
}
test("AXB-0201 AC1 button stepping, wrap, exact scroll order/options and retained focus",async()=>{
  const scroll=recordScrolling();
  try {
    const {page,calls}=await mountPair(kIds[0],kIds[1]);
    expect(position(page)).toBeNull();expect(current(page)).toHaveLength(0);
    next(page).focus();fireEvent.click(next(page));assertStep(page,0);expect(next(page)).toHaveFocus();
    expect(scroll.calls).toEqual([{text:"cat",options:opts},{text:"dog",options:opts}]);
    fireEvent.click(next(page));assertStep(page,1);
    fireEvent.click(next(page));assertStep(page,0);
    previous(page).focus();fireEvent.click(previous(page));assertStep(page,1);expect(previous(page)).toHaveFocus();
    expect(scroll.calls.map(c=>c.text)).toEqual(["cat","dog","mat.","rug.","cat","dog","mat.","rug."]);
    expect(scroll.calls.every(c=>JSON.stringify(c.options)===JSON.stringify(opts))).toBe(true);
    expect(calls).toHaveLength(2);
  } finally {scroll.restore();}
});
test("AXB-0201 AC2 exact chord and all refusal conditions",async()=>{
  const {page}=await mountPair(kIds[0],kIds[1]);
  const ctrl={ctrlKey:true,altKey:true},meta={metaKey:true,altKey:true};
  document.body.focus();
  expect(chord(document.body,"ArrowDown",ctrl).defaultPrevented).toBe(true);assertStep(page,0);
  expect(chord(document.body,"ArrowUp",meta).defaultPrevented).toBe(true);assertStep(page,1);
  const foreign=document.createElement("button");document.body.append(foreign);
  const shadow=foreign.attachShadow({mode:"open"}),insideShadow=document.createElement("input");shadow.append(insideShadow);
  const input=document.createElement("input"),textarea=document.createElement("textarea");page.append(input,textarea);
  try {
    for(const [target,code,mods,altGraph] of [
      [document.body,"ArrowDown",{...ctrl,shiftKey:true},false],
      [document.body,"ArrowDown",{ctrlKey:true},false],
      [document.body,"ArrowDown",{altKey:true},false],
      [document.body,"F7",ctrl,false],
      [part(page,"select-a"),"ArrowDown",ctrl,false],
      [part(page,"select-b").firstElementChild!,"ArrowDown",ctrl,false],
      [document.body,"ArrowDown",ctrl,true],
      [input,"ArrowDown",ctrl,false],[textarea,"ArrowDown",ctrl,false],
      [foreign,"ArrowDown",ctrl,false],[insideShadow,"ArrowDown",ctrl,false],[window,"ArrowDown",ctrl,false],
    ] as const){
      expect(chord(target,code,mods,altGraph).defaultPrevented).toBe(false);assertStep(page,1);
    }
    expect(chord(document.body,"ArrowDown",ctrl,false,true).defaultPrevented).toBe(true);assertStep(page,1);
    const focused=next(page);focused.focus();
    expect(chord(focused,"ArrowDown",ctrl).defaultPrevented).toBe(true);assertStep(page,0);expect(focused).toHaveFocus();
    let propagated=0;const record=()=>{propagated++;};
    window.addEventListener("keydown",record);
    try{expect(chord(document.documentElement,"ArrowUp",meta).defaultPrevented).toBe(true);assertStep(page,1);expect(propagated).toBe(1);}
    finally{window.removeEventListener("keydown",record);}
  } finally {foreign.remove();input.remove();textarea.remove();}
});
test("AXB-0201 AC3 Swap resets position and exact admitted pair with no read",async()=>{
  const {page,calls}=await mountPair(kIds[0],kIds[1]);
  fireEvent.click(next(page));assertStep(page,0);
  const swap=part(page,"swap");swap.focus();fireEvent.click(swap);
  expect(current(page)).toHaveLength(0);expect(position(page)).toBeNull();
  expect(next(page)).toBeInTheDocument();expect(previous(page)).toBeInTheDocument();
  expect(swap).toHaveFocus();expect(source("A").textContent).toBe(K2);expect(source("B").textContent).toBe(K1);
  expect(calls).toHaveLength(2);fireEvent.click(previous(page));assertStep(page,1);
});
test("AXB-0201 AC4 non-change ready states render no controls or chord handling",async()=>{
  for(const [a,b] of [[v1,v2],[kIds[1],kIds[2]],[kIds[5],kIds[6]]]){
    const ui=await mountPair(a,b);
    expect(next(ui.page)).toBeNull();expect(previous(ui.page)).toBeNull();expect(position(ui.page)).toBeNull();
    expect(chord(document.body,"ArrowDown",{ctrlKey:true,altKey:true}).defaultPrevented).toBe(false);ui.unmount();
  }
});
test("AXB-0201 one-sided marks scroll only their side; listener cleans up on unmount",async()=>{
  const scroll=recordScrolling();
  try{
    const ui=await mountPair(kIds[3],kIds[4]);fireEvent.click(previous(ui.page));assertStep(ui.page,0,1);
    expect(current(ui.page).map(e=>e.tagName)).toEqual(["INS"]);
    expect(scroll.calls).toEqual([{text:"Dawn comes.",options:opts}]);
    fireEvent.click(part(ui.page,"swap"));expect(position(ui.page)).toBeNull();
    fireEvent.click(next(ui.page));assertStep(ui.page,0,1);expect(current(ui.page).map(e=>e.tagName)).toEqual(["DEL"]);
    expect(scroll.calls).toEqual([{text:"Dawn comes.",options:opts},{text:"Dawn comes.",options:opts}]);
    expect(source("A").textContent).toBe(K5);expect(source("B").textContent).toBe(K4);ui.unmount();
    expect(chord(document.body,"ArrowDown",{ctrlKey:true,altKey:true}).defaultPrevented).toBe(false);
  }finally{scroll.restore();}
});
test("AXB-0201 cross-Delivery selection, superseded response, failed read and retry clear current navigation",async()=>{
  const late=deferred<ReturnType<typeof ok>>(),held=deferred<ReturnType<typeof ok>>();
  const {calls}=mockApi([
    {method:"GET",path:textPath(v1),reply:(_,n)=>n===1?late.promise:ok(text(v1))},
    {method:"GET",path:textPath(v2),reply:(_,n)=>n===0?held.promise:ok(text(v2))},
    {method:"GET",path:textPath(v3),reply:(_,n)=>n===2?{status:500,body:null}:ok(text(v3))},
  ]);
  const ui=render(<ComparePage chapterId={chapter.id} versions={choices} a={v1} b={v3} timeZone="UTC"/>);
  const page=ui.container.querySelector('[data-surface="compare"]')!;
  await screen.findByRole("region",{name:"Text A"});fireEvent.click(next(page));assertStep(page,0,1);
  fireEvent.change(part(page,"select-b"),{target:{value:v2}});
  await waitFor(()=>expect(calls).toHaveLength(4));
  expect(page).toHaveAttribute("data-state","loading");expect(page).not.toHaveAttribute("data-diff");
  expect(next(page)).toBeNull();expect(position(page)).toBeNull();expect(chord(document.body,"ArrowDown",{ctrlKey:true,altKey:true}).defaultPrevented).toBe(false);
  fireEvent.change(part(page,"select-a"),{target:{value:v3}});
  await screen.findByRole("region",{name:"Text A"});expect(page).toHaveAttribute("data-diff","changes");
  expect(source("A").textContent).toBe("");expect(source("B").textContent).toBe(rawV2);
  fireEvent.click(next(page));assertStep(page,0,1);
  await act(async()=>{late.resolve(ok(text(v1)));held.resolve(ok(text(v2)));});
  assertStep(page,0,1);expect(source("A").textContent).toBe("");expect(calls).toHaveLength(6);
  fireEvent.change(part(page,"select-b"),{target:{value:v1}});await screen.findByRole("alert");
  expect(page).not.toHaveAttribute("data-diff");expect(next(page)).toBeNull();expect(position(page)).toBeNull();
  expect(chord(document.body,"ArrowDown",{ctrlKey:true,altKey:true}).defaultPrevented).toBe(false);
  fireEvent.click(part(page,"try-again"));await screen.findByRole("region",{name:"Text A"});
  expect(position(page)).toBeNull();expect(current(page)).toHaveLength(0);expect(source("B").textContent).toBe(rawV1);
  expect(calls).toHaveLength(10);expect(calls.every(c=>c.method==="GET")).toBe(true);
});
