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
