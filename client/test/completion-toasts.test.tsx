import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {createCompletionToasts} from "../src/toast/completionToasts";
import {CompletionToasts} from "../src/toast/CompletionToasts";
import {mountShell} from "./toolbarPullBackFixtures";
import {deferred} from "./helpers";
import {pullPath,success} from "./d18Fixtures";
import {reply} from "./d06.fixtures";
const msg="Chapter pulled back for revision.";
afterEach(()=>vi.useRealTimers());

test("exact dwell pauses independently for hover, focus and hidden document",()=>{
 vi.useFakeTimers(); const s=createCompletionToasts(6000,()=>Date.now());
 const receipt={};s.show(receipt,msg);
 const id=s.snapshot()[0]!.id;
 vi.advanceTimersByTime(2000);s.pause(id,"hover",true);
 vi.advanceTimersByTime(5000);s.pause(id,"focus",true);s.pause(id,"hover",false);s.setHidden(true);
 vi.advanceTimersByTime(5000);s.pause(id,"focus",false);s.setHidden(false);
 vi.advanceTimersByTime(3999);expect(s.snapshot()).toHaveLength(1);
 vi.advanceTimersByTime(1);expect(s.snapshot()).toHaveLength(0);
 s.show(receipt,msg);expect(s.snapshot()).toHaveLength(0);s.clear();
});

test("max two, no focused eviction, oldest other expires and optional action consumes once",()=>{
 vi.useFakeTimers(); const s=createCompletionToasts(6000,()=>Date.now());const run=vi.fn();
 s.show({},"First",{label:"Open",run});s.show({},"Second");const [a,b]=s.snapshot().map(n=>n.id);
 s.pause(a!,"focus",true);s.show({},"Third");
 expect(s.snapshot().map(n=>n.sentence)).toEqual(["First","Third"]);
 const c=s.snapshot()[1]!.id;s.pause(c,"hover",true);s.show({},"Dropped");
 expect(s.snapshot()).toHaveLength(2);
 vi.advanceTimersByTime(8000);
 s.act(b!);s.act(a!);s.act(a!);expect(run).toHaveBeenCalledTimes(1);
 s.clear();vi.advanceTimersByTime(8000);expect(s.snapshot()).toHaveLength(0);
});

test("persistent polite live host, optional action keyboard preserves existing ownership",()=>{
 vi.useFakeTimers();const s=createCompletionToasts(6000,()=>Date.now());const run=vi.fn();
 const ui=render(<CompletionToasts store={s}/>);
 const host=ui.container.querySelector('[aria-live="polite"]')!;
 expect(host).toBeInTheDocument();expect(host.children).toHaveLength(0);
 act(()=>s.show({},"Done.",{label:"Open",run}));
 expect(host.children).toHaveLength(1);expect(host).toHaveTextContent("Done.");
 const control=screen.getByRole("button",{name:"Open"});
 expect(control).not.toHaveFocus();act(()=>control.focus());
 act(()=>vi.advanceTimersByTime(6200));expect(control).toBeInTheDocument();
 fireEvent.click(control);expect(run).toHaveBeenCalledTimes(1);
 expect(host.children).toHaveLength(0);expect(host).toBeInTheDocument();
 ui.unmount();
});

test("only a confirmed original toolbar attempt reports once and never changes transport",async()=>{
 const gate=deferred<ReturnType<typeof reply>>(), ui=await mountShell(()=>gate.promise);
 const card=()=>ui.container.querySelector('[data-part="toast"]');
 fireEvent.click(ui.button);fireEvent.click(ui.button);
 expect(card()).toBeNull();
 expect(ui.calls.filter(c=>c.path===pullPath&&c.method==="POST")).toHaveLength(1);
 await act(async()=>gate.resolve(reply(success)));
 await waitFor(()=>expect(card()).toHaveTextContent(msg));
 expect(ui.container.querySelectorAll('[data-part="toast"]')).toHaveLength(1);
 expect(card()?.querySelector("button")).toBeNull();
 expect(ui.calls.filter(c=>c.path===pullPath&&c.method==="POST")).toHaveLength(1);
});
