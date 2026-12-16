import {useLayoutEffect,useSyncExternalStore} from "react";
import type {CompletionToasts as Toasts} from "./completionToasts";
import "./completion-toast.css";

export function CompletionToasts({store}:{store:Toasts}) {
  const items=useSyncExternalStore(store.subscribe,store.snapshot,store.snapshot);
  useLayoutEffect(()=>{
    const sync=()=>store.setHidden(document.visibilityState==="hidden");
    sync();
    document.addEventListener("visibilitychange",sync);
    return ()=>{document.removeEventListener("visibilitychange",sync);store.clear();};
  },[store]);
  return <>
    <div className="ax-toast-announcer" aria-live="polite" aria-atomic="false" aria-relevant="additions">
      {items.map(n=><span key={n.id}>{n.sentence}</span>)}
    </div>
    {items.length>0 && <div className="ax-toast-stack" data-part="toast-stack">
      {items.map(n=><div key={n.id} className="ax-toast" data-part="toast"
        onPointerEnter={e=>{if(e.pointerType!=="touch")store.pause(n.id,"hover",true);}}
        onPointerLeave={()=>store.pause(n.id,"hover",false)}
        onFocus={()=>store.pause(n.id,"focus",true)}
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))store.pause(n.id,"focus",false);}}>
        <span>{n.sentence}</span>
        {n.action&&<button type="button" className="ax-button ax-button--quiet"
          onClick={()=>store.act(n.id)}>{n.action.label}</button>}
      </div>)}
    </div>}
  </>;
}
