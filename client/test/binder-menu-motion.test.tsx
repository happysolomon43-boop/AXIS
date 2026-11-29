import {act,fireEvent,render,screen} from "@testing-library/react";
import {Binder} from "../src/binder/Binder";
import {mockApi} from "./helpers";
import {tree,list,listPath,ok} from "./revisionFixtures";
import {expect,test,vi} from "vitest";
import {readMotionMs,fadeOutDriver} from "../src/shell/overlayExitMotion";
import css from "../src/styles/binder-menu-motion.css?raw";
import tokens from "../src/styles/tokens.css?raw";
test("exact opacity rules and inherited easing token",()=>{
  expect(css.trim().replace(/\s+/g," ")).toBe("@keyframes ax-binder-menu-arrive { from { opacity: 0; } to { opacity: 1; } } .ax-binder__menu { animation: ax-binder-menu-arrive var(--ax-dur-enter) var(--ax-ease-out) both; } .ax-binder__menu[inert] { pointer-events: none; } @media (prefers-reduced-motion: reduce) { .ax-binder__menu { animation: none; } }");
  expect(tokens).toMatch(/--ax-ease-in:\s*cubic-bezier\(0\.7,\s*0,\s*0\.84,\s*1\)/);
});
test("motion parsing and exact animation options",()=>{
  const node=document.createElement("div");document.body.append(node);
  try{
    for(const [value,ms] of [["160ms",160],[".16s",160],["0ms",0],["-1ms",160],["bad",160]] as const){node.style.setProperty("--ax-dur-exit",value);expect(readMotionMs(node,"--ax-dur-exit",160)).toBe(ms)}
    node.style.setProperty("--ax-dur-exit","160ms");node.style.opacity=".5";
    const animation={onfinish:null as null|(()=>void),oncancel:null as null|(()=>void),cancel:vi.fn()};
    const animate=vi.fn(()=>animation);Object.defineProperty(node,"animate",{value:animate});
    const complete=vi.fn();const cleanup=fadeOutDriver(node,complete);
    expect(animate).toHaveBeenCalledWith([{opacity:"0.5"},{opacity:"0"}],{duration:160,easing:"cubic-bezier(0.7, 0, 0.84, 1)",fill:"forwards"});
    animation.onfinish?.();expect(complete).toHaveBeenCalledTimes(1);
    if(typeof cleanup==="function")cleanup();expect(animation.cancel).toHaveBeenCalledTimes(1);expect(animation.onfinish).toBeNull();
  }finally{node.remove()}
});

class FakeAnimation {
  onfinish:(()=>void)|null=null;
  oncancel:(()=>void)|null=null;
  cancel=vi.fn(()=>this.oncancel?.());
  finish(){this.onfinish?.()}
}
const part=(root:ParentNode,name:string)=>root.querySelector<HTMLElement>('[data-part="'+name+'"]')!;
test("BC9: mounted Binder exits the same inert node, restores focus and ignores obsolete animation completion",async()=>{
  const animations:FakeAnimation[]=[];
  const originalAnimate=Object.getOwnPropertyDescriptor(Element.prototype,"animate");
  const originalStyle=window.getComputedStyle.bind(window);
  const animate=vi.fn(function(this:Element){const a=new FakeAnimation();animations.push(a);return a});
  Object.defineProperty(Element.prototype,"animate",{configurable:true,value:animate});
  vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false})));
  const styles=vi.spyOn(window,"getComputedStyle").mockImplementation((element,pseudo)=>{
    const actual=originalStyle(element,pseudo);
    if(!element.matches(".ax-binder__menu"))return actual;
    return new Proxy(actual,{get(target,key){
      if(key==="opacity")return "0.4";
      if(key==="getPropertyValue")return (name:string)=>name==="--ax-dur-exit"?"160ms":target.getPropertyValue(name);
      const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;
    }});
  });
  const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(list)}]);
  const ui=render(<Binder tree={tree}/>);
  try{
    await screen.findByRole("button",{name:"Open Chapter 1"});
    const triggers=Array.from(ui.container.querySelectorAll<HTMLButtonElement>('[data-part="chapter-menu-trigger"]'));
    const opener=part(ui.container,"chapter-open");
    const close=(node:HTMLElement)=>fireEvent.keyDown(node.querySelector('[role="menuitem"]')!,{key:"Escape"});
    fireEvent.click(triggers[0]);const first=screen.getByRole("menu");
    close(first);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledWith([{opacity:"0.4"},{opacity:"0"}],{duration:160,easing:"cubic-bezier(0.7, 0, 0.84, 1)",fill:"forwards"});
    expect(part(ui.container,"chapter-menu")).toBe(first);expect(first.inert).toBe(true);expect(first).toHaveAttribute("aria-hidden","true");
    expect(first).not.toHaveAttribute("role");expect(triggers[0]).toHaveAttribute("aria-expanded","false");expect(opener).toHaveFocus();
    const stale=animations[0].onfinish!;
    fireEvent.click(first.querySelector('[data-part="chapter-end-revision"]')!);expect(calls).toHaveLength(1);
    fireEvent.click(triggers[1]);expect(first).not.toBeInTheDocument();expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    const second=screen.getByRole("menu");act(()=>stale());expect(screen.getByRole("menu")).toBe(second);
    close(second);act(()=>animations[1].finish());expect(second).not.toBeInTheDocument();expect(animations[1].cancel).toHaveBeenCalledTimes(1);
    fireEvent.click(triggers[0]);const third=screen.getByRole("menu");close(third);
    act(()=>animations[2].oncancel?.());expect(third).not.toBeInTheDocument();expect(animations[2].cancel).toHaveBeenCalledTimes(1);
    fireEvent.click(triggers[0]);const fourth=screen.getByRole("menu");close(fourth);fireEvent.click(part(ui.container,"book-toggle"));
    expect(fourth).not.toBeInTheDocument();expect(animations[3].cancel).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  }finally{
    ui.unmount();styles.mockRestore();vi.unstubAllGlobals();
    if(originalAnimate)Object.defineProperty(Element.prototype,"animate",originalAnimate);else Reflect.deleteProperty(Element.prototype,"animate");
  }
});
test("BC9: no animation for reduced motion, unavailable API, zero duration or throwing animate",()=>{
  const node=document.createElement("div");document.body.append(node);
  try{
    node.style.setProperty("--ax-dur-exit","160ms");
    const animate=vi.fn(()=>{throw new Error("animation unsupported")});
    Object.defineProperty(node,"animate",{configurable:true,value:animate});
    const complete=vi.fn();
    vi.stubGlobal("matchMedia",vi.fn(()=>({matches:true})));
    fadeOutDriver(node,complete);expect(complete).toHaveBeenCalledTimes(1);expect(animate).not.toHaveBeenCalled();
    vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false})));
    node.style.setProperty("--ax-dur-exit","0ms");fadeOutDriver(node,complete);expect(complete).toHaveBeenCalledTimes(2);expect(animate).not.toHaveBeenCalled();
    node.style.setProperty("--ax-dur-exit","160ms");fadeOutDriver(node,complete);expect(complete).toHaveBeenCalledTimes(3);expect(animate).toHaveBeenCalledTimes(1);
    Object.defineProperty(node,"animate",{configurable:true,value:undefined});fadeOutDriver(node,complete);expect(complete).toHaveBeenCalledTimes(4);
    for(const value of ["","12px","-5ms"]){node.style.setProperty("--ax-dur-exit",value);expect(readMotionMs(node,"--ax-dur-exit",160)).toBe(160)}
  }finally{vi.unstubAllGlobals();node.remove()}
});
