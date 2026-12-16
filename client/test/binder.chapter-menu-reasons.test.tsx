import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useRef } from "react";
import { ChapterRow } from "../src/binder/ChapterRow";
import { chapterMenuReasons } from "../src/binder/chapterMenuReason";
import { ReasonTooltip } from "../src/components/ReasonTooltip";
import { itemA, itemB, revised, tree, row, part, list, listPath, A, B, pullPath } from "./d18Fixtures";
import { Binder } from "../src/binder/Binder";
import { reply } from "./d06.fixtures";
import { deferred, mockBinderApi } from "./helpers";

const current = "This chapter is already open.";
const lock = "Wait for the current Draft action to finish.";
const pending = "Wait for the current Binder action to finish.";
const open = () => screen.getByRole("menuitem", { name: "Open chapter" });
const pull = () => screen.getByRole("menuitem", { name: "Pull back to Draft" });

test("DF-200 gives exact precedence without changing eligibility", () => {
  expect(chapterMenuReasons({live:true,current:true,locked:true,pending:true,canPullBack:false,canEnd:true}))
    .toEqual({open:"binder.menuReason.current",pullBack:null,end:"binder.menuReason.pending"});
  expect(chapterMenuReasons({live:false,current:true,locked:true,pending:true,canPullBack:true,canEnd:true}))
    .toEqual({open:null,pullBack:null,end:null});
});

test("current and shared pending locks describe existing native menu commands without activation", () => {
  const onOpen=vi.fn(),onPullBack=vi.fn(),onEndRevision=vi.fn(),onDismiss=vi.fn();
  const callbacks={onOpen,onPullBack,onEndRevision,onDismiss};
  const content = (shown:boolean, locked:boolean, inFlight:boolean, currentChapter:boolean) =>
    <ul><ChapterRow item={itemA} position={1} menuInstance={1} menuOpen={shown} current={currentChapter}
      operationPending={inFlight} locked={locked} {...callbacks} /></ul>;
  const ui=render(content(true,true,true,true));
  expect(open()).toHaveAccessibleDescription(current);
  expect(open()).toHaveFocus();
  expect(pull()).toHaveAccessibleDescription(pending);
  const id=pull().getAttribute("aria-describedby")!;
  fireEvent.keyDown(open(),{key:"ArrowDown"});
  expect(pull()).toHaveFocus();
  fireEvent.click(screen.getByRole("tooltip"));
  fireEvent.click(open());fireEvent.click(pull());
  expect(onOpen).not.toHaveBeenCalled();expect(onPullBack).not.toHaveBeenCalled();
  ui.rerender(content(true,true,false,true));
  expect(pull()).toHaveAttribute("aria-describedby",id);
  expect(pull()).toHaveAccessibleDescription(lock);
  ui.rerender(content(true,false,false,false));
  expect(pull()).not.toHaveAttribute("aria-describedby");expect(document.getElementById(id)).toBeNull();
  expect(open()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(pull());expect(onPullBack.mock.calls).toEqual([[true]]);
  ui.rerender(content(false,true,true,true));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(ui.container.querySelector('[data-part="chapter-menu"]')).toHaveAttribute("inert");
  expect(ui.container.querySelector('[data-part="chapter-menu"] [aria-describedby]')).toBeNull();
  expect(document.body.querySelector(".ax-tooltip")).toBeNull();
});

test("End revision uses the same lock only while eligible, and released write actions remain absent", () => {
  const item={...itemA,sync:revised,revision_token:"11111111-1111-4111-8111-111111111111"};
  const end=vi.fn();
  const ui=render(<ul><ChapterRow item={item} position={1} menuOpen locked onEndRevision={end} /></ul>);
  const command=screen.getByRole("menuitem",{name:"End revision without sending"});
  expect(command).toHaveAccessibleDescription(lock);
  fireEvent.click(command);expect(end).not.toHaveBeenCalled();
  ui.rerender(<ul><ChapterRow item={item} position={1} menuOpen locked released onEndRevision={end} /></ul>);
  expect(screen.queryByRole("menuitem",{name:"End revision without sending"})).toBeNull();
});

test("a later dwell in one menu group displaces visibility, not descriptions or unrelated tooltips", () => {
  const Test = () => {
    const a=useRef<HTMLButtonElement>(null), b=useRef<HTMLButtonElement>(null), c=useRef<HTMLButtonElement>(null);
    return <><button ref={a} aria-describedby="one-desc">One</button><button ref={b} aria-describedby="two-desc">Two</button>
      <button ref={c} aria-describedby="three-desc">Other</button>
      <ReasonTooltip anchor={a} active reason="First reason" descriptionId="one-desc" group="a" />
      <ReasonTooltip anchor={b} active reason="Second reason" descriptionId="two-desc" group="a" />
      <ReasonTooltip anchor={c} active reason="Unrelated reason" descriptionId="three-desc" />
    </>;
  };
  vi.useFakeTimers();
  try {
    render(<Test/>);
    const one=screen.getByRole("button",{name:"One"}), two=screen.getByRole("button",{name:"Two"}), three=screen.getByRole("button",{name:"Other"});
    act(()=>one.focus());expect(screen.getByRole("tooltip")).toHaveTextContent("First reason");
    fireEvent.pointerEnter(two,{pointerType:"mouse"});
    act(()=>vi.advanceTimersByTime(499));
    expect(screen.getByRole("tooltip")).toHaveTextContent("First reason");
    act(()=>vi.advanceTimersByTime(1));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Second reason");
    expect(one).toHaveAccessibleDescription("First reason");
    expect(one).toHaveFocus();
    fireEvent.pointerEnter(three,{pointerType:"mouse"});act(()=>vi.advanceTimersByTime(500));
    expect(screen.getAllByRole("tooltip").map(e=>e.textContent).sort()).toEqual(["Second reason","Unrelated reason"]);
  } finally { vi.useRealTimers(); }
});

test("retarget and Escape release old descriptors without adding fetches compared with existing pending write", async () => {
  const held=deferred<ReturnType<typeof reply>>();
  const {calls}=mockBinderApi([{method:"GET",path:listPath,reply:reply(list)},{method:"POST",path:pullPath,reply:()=>held.promise}]);
  const opened=vi.fn();
  const ui=render(<Binder tree={tree} openChapterId={A} onOpenChapter={opened}/>);
  await screen.findByRole("button",{name:"Open Chapter 2"});
  const triggerA=part(row(ui.container,A),"chapter-menu-trigger"),triggerB=part(row(ui.container,B),"chapter-menu-trigger");
  fireEvent.click(triggerA);
  expect(open()).toHaveAccessibleDescription(current);
  const oldId=open().getAttribute("aria-describedby")!;
  fireEvent.click(pull());
  fireEvent.click(triggerB);
  expect(document.getElementById(oldId)).toBeNull();
  expect(pull()).toHaveAccessibleDescription(pending);
  fireEvent.click(pull());
  expect(calls.map(c=>c.method)).toEqual(["GET","POST"]);
  fireEvent.keyDown(open(),{key:"Escape"});
  expect(within(row(ui.container,B)).getByRole("button",{name:"Open Chapter 1"})).toHaveFocus();
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(opened).not.toHaveBeenCalled();
  ui.unmount();
});

test("hiding a Part row cancels a pending source without creating a replacement description", () => {
  const ui=render(<ul><ChapterRow item={itemB} position={1} menuOpen locked /></ul>);
  const remember=open().getAttribute("aria-describedby")!;
  ui.rerender(<ul><ChapterRow item={itemB} position={1} menuOpen locked partHidden /></ul>);
  expect(document.getElementById(remember)).toBeNull();
  expect(ui.container.querySelector("[aria-describedby]")).toBeNull();
});
