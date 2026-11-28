import {act,renderHook} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {useOverlayExit} from "../src/shell/useOverlayExit";
test("default completes at committed close",()=>{
  const {result}=renderHook(()=>useOverlayExit<string>());
  act(()=>result.current.show("a","a"));expect(result.current.current?.phase).toBe("open");
  act(()=>result.current.close());expect(result.current.current).toBeNull();
});
test("replacement cancels the matching driver, stale completion does not remove new instance",()=>{
  const node=document.createElement("div");document.body.append(node);
  const cleanup=vi.fn();let finish=()=>{};
  const drive=vi.fn((_node:HTMLElement,complete:()=>void)=>{finish=complete;return cleanup});
  const {result,unmount}=renderHook(()=>useOverlayExit<string>(drive));
  try{
    act(()=>{result.current.attachExitElement(node);result.current.show("a","a")});
    const instance=result.current.current?.instance;
    act(()=>result.current.show("a","different"));expect(result.current.current?.instance).toBe(instance);
    act(()=>result.current.close());expect(result.current.current?.phase).toBe("exiting");expect(drive).toHaveBeenCalledTimes(1);
    act(()=>result.current.close());expect(drive).toHaveBeenCalledTimes(1);
    const stale=finish;act(()=>result.current.show("b","b"));expect(cleanup).toHaveBeenCalledTimes(1);
    act(()=>stale());expect(result.current.current?.key).toBe("b");
    act(()=>result.current.close());act(()=>finish());expect(result.current.current).toBeNull();expect(cleanup).toHaveBeenCalledTimes(2);
  }finally{unmount();node.remove()}
});
test("synchronous completion still releases returned cleanup exactly once",()=>{
  const node=document.createElement("div");document.body.append(node);
  const cleanup=vi.fn();const {result,unmount}=renderHook(()=>useOverlayExit<number>((_,complete)=>{complete();return cleanup}));
  try{act(()=>{result.current.attachExitElement(node);result.current.show("a",1)});act(()=>result.current.close());expect(result.current.current).toBeNull();expect(cleanup).toHaveBeenCalledTimes(1)}finally{unmount();node.remove()}
});
