import { useLayoutEffect, useRef, useState } from "react";
import { usePadCapture } from "./usePadCapture";
import { validCapture } from "./transport";
import "./pad.css";

const time = new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit"});
export function Pad({ seriesId,id,open,onClose,theme }:
  {seriesId:string;id:string;open:boolean;onClose:()=>void;theme:string}) {
  const model = usePadCapture(seriesId,open);
  const panel = useRef<HTMLElement>(null);
  const [composing,setComposing] = useState(false);
  useLayoutEffect(()=> { if (open) panel.current?.focus(); },[open]);
  const pending = model.writeState === "pending", sending = model.writeState === "sending";
  const readMessage = model.listState === "loading" ? "Loading Scraps…" :
    model.listState === "loaded" && !model.rows.length ? "Nothing set down yet" : null;
  return <aside id={id} ref={panel} className="ax-pad ax-leaf" data-theme={theme} data-region="pad"
    aria-label="The Pad" tabIndex={-1} hidden={!open} onKeyDown={ev=>{
      if (ev.key !== "Escape" || ev.nativeEvent.isComposing || composing || ev.defaultPrevented) return;
      ev.preventDefault(); ev.stopPropagation(); onClose();
    }}>
    <div className="ax-pad__bar">
      <h2>The Pad</h2>
      <button data-part="pad-close" type="button" className="ax-button ax-button--quiet" onClick={onClose}>Close</button>
    </div>
    <h3 className="ax-pad__sub"><span>Scraps</span></h3>
    <div className="ax-pad__inbox" data-part="pad-inbox">
      {readMessage && <p className="ax-pad__status" role="status">{readMessage}</p>}
      {model.listState === "error" && <div className="ax-pad__failure">
        <p role="status">Couldn’t load Scraps.</p>
        <button type="button" className="ax-button ax-button--quiet" onClick={model.retryRead}>Retry</button>
      </div>}
      {model.rows.length > 0 && <ul aria-label="Scraps inbox">{model.rows.map(row=>
        <li key={row.id} data-part="pad-receipt" data-scrap-id={row.id}>
          <span>Quick capture, <time dateTime={row.created_at}>{time.format(new Date(row.created_at))}</time></span>
          <p>{row.content}</p>
        </li>)}</ul>}
      {model.cursor !== null && <button type="button" className="ax-button ax-button--quiet"
        disabled={model.listState === "loading"} onClick={model.more}>Show earlier</button>}
    </div>
    <form className="ax-pad__capture" onSubmit={ev=>{ ev.preventDefault(); if (!composing) model.submit(); }}>
      <label htmlFor={id+"-field"}>Set something down</label>
      <textarea id={id+"-field"} value={model.content} placeholder="Set something down…"
        readOnly={pending || sending}
        onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
        onChange={ev=>model.update(ev.currentTarget.value)} />
      <button data-part="pad-capture" type="submit" className="ax-button ax-button--quiet"
        disabled={composing || pending || sending || !validCapture(model.content)}>Capture</button>
      {model.content.trim() && !validCapture(model.content) && <p role="status">Use plain text up to 12,288 bytes.</p>}
      {sending && <p role="status">Saving capture…</p>}
      {model.writeState === "saved" && <p role="status">Captured in Scraps.</p>}
      {model.writeState === "refused" && <p role="status">Couldn’t save this capture. Your text is still here.</p>}
      {pending && <div className="ax-pad__pending">
        <p role="status">1 capture pending. It will retry when you are online in this tab. Keep this tab on this Series until it’s saved.</p>
        <button type="button" className="ax-button ax-button--quiet" onClick={model.retry}>Retry</button>
      </div>}
    </form>
  </aside>;
}
