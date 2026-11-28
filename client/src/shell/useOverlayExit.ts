import {useCallback,useLayoutEffect,useRef,useState} from "react";

export type OverlayExitDriver = (element:HTMLElement,complete:()=>void)=>void|(()=>void);
export type OverlayInstance<T> = {instance:number;key:string;payload:T;phase:"open"|"exiting"};
export type OverlayLifetime<T> = {
  current:OverlayInstance<T>|null;
  show:(key:string,payload:T)=>void;
  close:()=>void;
  dispose:()=>void;
  attachExitElement:(element:HTMLElement|null)=>void;
};
type Exit = {instance:number;released:boolean;cleanup?:()=>void};
function release(exit:Exit) {
  if(exit.released)return;
  exit.released=true;
  try{exit.cleanup?.();}catch{/* Cleanup cannot obstruct disposal. */}
}
export function useOverlayExit<T>(driver?:OverlayExitDriver):OverlayLifetime<T> {
  const [current,setCurrent]=useState<OverlayInstance<T>|null>(null);
  const live=useRef<OverlayInstance<T>|null>(null);
  const next=useRef(0);
  const element=useRef<HTMLElement|null>(null);
  const active=useRef<Exit|null>(null);
  const mounted=useRef(true);
  const driverRef=useRef(driver);driverRef.current=driver;
  const cancel=useCallback(()=>{
    const exit=active.current;active.current=null;
    if(exit)release(exit);
  },[]);
  const publish=useCallback((value:OverlayInstance<T>|null)=>{
    live.current=value;
    if(mounted.current)setCurrent(value);
  },[]);
  const show=useCallback((key:string,payload:T)=>{
    if(!mounted.current || (live.current?.key===key&&live.current.phase==="open"))return;
    cancel();
    publish({instance:++next.current,key,payload,phase:"open"});
  },[cancel,publish]);
  const close=useCallback(()=>{
    const value=live.current;
    if(value?.phase==="open")publish({...value,phase:"exiting"});
  },[publish]);
  const dispose=useCallback(()=>{
    if(live.current===null)return;
    cancel();publish(null);
  },[cancel,publish]);
  const attachExitElement=useCallback((node:HTMLElement|null)=>{element.current=node;},[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;live.current=null;cancel();};
  },[cancel]);
  useLayoutEffect(()=>{
    if(current?.phase!=="exiting" || live.current?.instance!==current.instance || active.current?.instance===current.instance)return;
    const exit:Exit={instance:current.instance,released:false};
    active.current=exit;
    const complete=()=>{
      if(exit.released || active.current!==exit || live.current?.instance!==exit.instance)return;
      active.current=null;
      publish(null);
      release(exit);
    };
    const node=element.current;
    if(!node?.isConnected || !driverRef.current){complete();return;}
    try{
      const cleanup=driverRef.current(node,complete);
      if(typeof cleanup==="function"){
        if(exit.released){try{cleanup();}catch{/* Already disposed. */}}
        else exit.cleanup=cleanup;
      }
    }catch{complete();}
  },[current,publish]);
  return {current,show,close,dispose,attachExitElement};
}
