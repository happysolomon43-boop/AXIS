import type { OverlayExitDriver } from "./useOverlayExit";

export function readMotionMs(element:Element,property:string,fallbackMs:number):number {
  const value=getComputedStyle(element).getPropertyValue(property).trim();
  const match=/^(\d+(?:\.\d+)?|\.\d+)(ms|s)$/.exec(value);
  if(!match)return fallbackMs;
  const result=Number(match[1])*(match[2]==="s"?1000:1);
  return Number.isFinite(result)?result:fallbackMs;
}
export const fadeOutDriver:OverlayExitDriver=(element,complete)=>{
  if((typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)||typeof element.animate!=="function"){
    complete();return;
  }
  const duration=readMotionMs(element,"--ax-dur-exit",160);
  if(!(duration>0)){complete();return;}
  let animation:Animation;
  try{
    const from=getComputedStyle(element).opacity||"1";
    animation=element.animate([{opacity:from},{opacity:"0"}],{duration,easing:"cubic-bezier(0.7, 0, 0.84, 1)",fill:"forwards"});
  }catch{complete();return;}
  animation.onfinish=complete;
  animation.oncancel=complete;
  return ()=>{animation.onfinish=null;animation.oncancel=null;animation.cancel();};
};
