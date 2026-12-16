import { useId } from "react";
import { copy } from "../copy";
import type { PartController } from "./parts";
import { PartReasonButton } from "./PartReasonButton";

export function PartControls({parts,onRefreshChapters,collapseReasonId,discardReasonId,reasonGroup}:{parts:PartController;onRefreshChapters:()=>void;collapseReasonId:string;discardReasonId:string;reasonGroup:string}){
  const section=useId(),heading=useId(),name=useId(),reason=useId(),formMessage=useId();
  const s=parts.state,form=s.form,writing=s.phase==="writing";
  const showReady=s.phase==="ready"||writing;
  const canCreate=showReady&&!!parts.catalogue?.chapter_ids.length;
  const canRefresh=["ready","failed","changed","unconfirmed","writing"].includes(s.phase);
  const createReason=parts.createReason;
  const action="ax-button ax-range__action ax-parts__action";
  const message=form?.invalidated?copy["binder.parts.invalidated"]:form?.invalid?copy["binder.parts.invalidName"]:null;
  return <section id={section} data-part="parts" className="ax-parts ax-range" aria-labelledby={heading} data-state={s.phase}>
    <h3 id={heading} className="ax-range__heading">{copy["binder.parts.label"]}</h3>
    <p data-part="parts-status" className="ax-parts__status ax-range__status" role={s.alert?"alert":"status"}>{s.message}</p>
    <div className="ax-parts__actions ax-range__actions">
      {canRefresh&&<button type="button" data-part="parts-refresh" className={action+" ax-button--secondary"} aria-disabled={!parts.refreshAllowed||undefined}
        onClick={parts.refresh}>{copy["binder.parts.refresh"]}</button>}
      {s.phase==="changed"&&s.vectorChanged&&<button type="button" data-part="parts-refresh-chapters" className={action+" ax-button--secondary"}
        aria-disabled={!parts.canRefreshChapters()||undefined} onClick={onRefreshChapters}>{copy["binder.parts.refreshChapters"]}</button>}
      {canCreate&&<>
        <PartReasonButton type="button" data-part="part-create" className={action+" ax-button--quiet"} aria-disabled={!!createReason||undefined}
          live reasonGroup={reasonGroup} reason={createReason} notice={createReason?{id:reason,text:createReason}:undefined}
          onClick={e=>parts.openCreate(e.currentTarget)}>{copy["binder.parts.create"]}</PartReasonButton>
        {createReason&&<p id={reason} className="ax-parts__reason">{createReason}</p>}
      </>}
      {parts.scopeActive&&!!parts.catalogue?.parts.length&&<p data-part="parts-collapse-reason" id={collapseReasonId} className="ax-parts__reason">{copy["binder.parts.clearScope"]}</p>}
    </div>
    {s.retained&&<div className="ax-parts__retained">
      {parts.catalogue?.parts.some(p=>parts.partReason(p.id,"rename")===copy["binder.parts.discardFirst"])&&<p id={discardReasonId} className="ax-parts__reason">{copy["binder.parts.discardFirst"]}</p>}
      <p className="ax-parts__reason">{copy["binder.parts.retained"]}</p>
      <p className="ax-parts__retained-value"><bdi dir="auto">{s.retained.value}</bdi></p>
      <button type="button" className={action+" ax-button--quiet"} onClick={parts.discard}>{copy["binder.parts.discard"]}</button>
    </div>}
    {form&&<form data-part="part-form" className="ax-parts__form" onSubmit={e=>{e.preventDefault();parts.apply();}}
      onKeyDown={e=>{if(e.key==="Escape"&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
        e.preventDefault();e.stopPropagation();parts.cancel();
      }}}>
      <div className="ax-field">
        <label htmlFor={name} className="ax-range__label">{copy["binder.parts.name"]}</label>
        <input id={name} data-part="part-name" className="ax-input" type="text" value={form.value} readOnly={writing}
          aria-invalid={form.invalid&&!form.invalidated||undefined} aria-describedby={message?formMessage:undefined} onChange={e=>parts.edit(e.currentTarget.value)}/>
        {message&&<p id={formMessage} className="ax-field-message" role="alert">{form.invalid&&!form.invalidated&&<span className="ax-glyph-square" aria-hidden="true"/>}{message}</p>}
      </div>
      <button type="submit" className={action+" ax-button--secondary"} aria-disabled={writing||form.invalidated||parts.busy||undefined}
        aria-describedby={form.invalidated?formMessage:undefined}>{copy[form.kind==="create"?"binder.parts.create":"binder.parts.rename"]}</button>
      <button type="button" className={action+" ax-button--quiet"} aria-disabled={writing||undefined} onClick={parts.cancel}>{copy["binder.parts.cancel"]}</button>
    </form>}
  </section>;
}
