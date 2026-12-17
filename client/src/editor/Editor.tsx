import "prosemirror-view/style/prosemirror.css";
import "../styles/page.css";
import "./editor.css";
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { AppliedTheme } from "../settings/deviceAppearance";
import { DOMSerializer, type Node } from "prosemirror-model";
import { EditorState, Plugin, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseKeymap } from "prosemirror-commands";
import { history, undo, redo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { copy } from "../copy";
import { blocksToDoc, editorDocumentToDoc, type EditorBlock } from "./model";
import type { EditorDocument, ParagraphLineageRecord } from "../api/types";
import { createParagraphIdentity, ParagraphAllocationError, type DraftIdentityOptions } from "./paragraphIdentity";

import { COPY_MIME, CUT_MIME, createDraftClipboardAuthority, planParagraphCut, planParagraphPaste, prepareParagraphCut, prepareParagraphMove, prepareParagraphCopy, neutralizePastedParagraphs } from "./paragraphClipboard";
import { paragraphIds, sameLineage } from "./paragraphLineage";

type Props = {
  blocks: EditorBlock[];
  appearanceTheme?: AppliedTheme;
  appearanceSize?: number;
  draftIdentity?: DraftIdentityOptions;
  restoredDocument?: EditorDocument | null;
  restoredLineage?:readonly ParagraphLineageRecord[];
  onLineageReader?:(read:()=>ParagraphLineageRecord[])=>void;
  preparedIdentity?: ReturnType<typeof createParagraphIdentity>;
  preparedDocument?: Node;
  onIdentityFailure?: () => void;
  editable: boolean;
  onDocChange: (doc: Node) => void;
  onReady?: (view: EditorView) => void;
  onDispose?: (view: EditorView) => void;
};

export function Editor({ blocks, editable, onDocChange, onReady, onDispose, draftIdentity, restoredDocument, preparedIdentity, preparedDocument, onIdentityFailure, restoredLineage, onLineageReader, appearanceTheme = "light", appearanceSize }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initial = useRef(blocks);
  const callbacks = useRef({ onDocChange, onReady, onDispose, onIdentityFailure, onLineageReader });
  callbacks.current = { onDocChange, onReady, onDispose, onIdentityFailure, onLineageReader };
  const canEdit = useRef(editable);
  canEdit.current = editable;

  useLayoutEffect(() => {
    const historyPlugin=history();
    const identity=preparedIdentity??createParagraphIdentity(draftIdentity?{
      ...draftIdentity,restoredLineage:restoredLineage??[],
      isHistoryReplay:tr=>tr.getMeta(historyPlugin)!==undefined,
    }:undefined);
    const initialDoc=preparedIdentity&&preparedDocument?preparedDocument:
      identity.initialize(preparedDocument??(restoredDocument?editorDocumentToDoc(restoredDocument):blocksToDoc(initial.current)));
    const authority=draftIdentity?createDraftClipboardAuthority():null;
    let alive=true, generation=0, plainOverride=false;
    let copied:{ticket:string; plain:string; source:Node; generation:number}|null=null;
    const lifecycle=new Plugin({
      view(view){
        return {
          update(){if(!view.editable){authority?.invalidate();copied=null;plainOverride=false;}},
          destroy(){authority?.destroy();copied=null;plainOverride=false;},
        };
      },
    });
    function editableNow(view:EditorView){return alive&&canEdit.current&&view.editable;}
    function notify(next:EditorState){callbacks.current.onDocChange(next.doc);}
    function changed(before:EditorState,after:EditorState){
      return !before.doc.eq(after.doc)||!sameLineage(identity.lineage(before),identity.lineage(after));
    }
    function reject(event:Event){
      event.preventDefault();
      callbacks.current.onIdentityFailure?.();
      return true;
    }
    function copyParagraph(view:EditorView,event:ClipboardEvent){
      copied=null;
      authority!.invalidate();
      if(!editableNow(view))return false;
      const prior=view.state, plan=planParagraphCut(prior), data=event.clipboardData;
      if(!plan||plan.nodes.length!==1||!plan.plain.trim()||!data)return false;
      const source=plan.nodes[0]!;
      try{
        const ticket="axis-copy-v1:"+authority!.reserveTicket().slice("axis-cut-v1:".length);
        const neutral=source.type.create({...source.attrs,block_uid:null},source.content,source.marks);
        const html=view.dom.ownerDocument.createElement("div");
        html.appendChild(DOMSerializer.fromSchema(prior.schema).serializeNode(neutral,{document:view.dom.ownerDocument}));
        const schemaHtml=html.innerHTML;
        data.setData("text/plain",plan.plain);
        data.setData("text/html",schemaHtml);
        data.setData(COPY_MIME,ticket);
        if(data.getData("text/plain")!==plan.plain||data.getData("text/html")!==schemaHtml||data.getData(COPY_MIME)!==ticket||
          !editableNow(view)||view.state!==prior)return false;
        copied={ticket,plain:plan.plain,source,generation};
      }catch{return false;}
      event.preventDefault();
      return true;
    }
    function cut(view:EditorView,event:ClipboardEvent){
      copied=null;
      authority!.invalidate();
      if(!editableNow(view))return false;
      const prior=view.state, plan=planParagraphCut(prior);
      if(plan===null)return false;
      let candidate:ReturnType<typeof prepareParagraphCut>, publish:()=>void;
      try{
        const ticket=authority!.reserveTicket();
        candidate=prepareParagraphCut(prior,identity,plan);
        const data=event.clipboardData;
        if(!data||typeof data.setData!=="function")throw new ParagraphAllocationError();
        const html=view.dom.ownerDocument.createElement("div");
        const serializer=DOMSerializer.fromSchema(prior.schema);
        for(const node of plan.nodes)html.appendChild(serializer.serializeNode(node,{document:view.dom.ownerDocument}));
        data.setData("text/plain",plan.plain);
        data.setData("text/html",html.innerHTML);
        data.setData(CUT_MIME,ticket);
        if(typeof data.getData==="function"&&(data.getData("text/plain")!==plan.plain||data.getData(CUT_MIME)!==ticket))
          throw new ParagraphAllocationError();
        if(!editableNow(view)||view.state!==prior)throw new ParagraphAllocationError();
        // The exact candidate is admitted but not live. Finish authority validation
        // before publishing either state, with no further allocation or application.
        publish=authority!.preparePublication({ticket,nodes:plan.nodes,ids:plan.nodes.map(n=>n.attrs.block_uid),plain:plan.plain,
          afterCutGeneration:generation+1,lineageDelta:candidate.lineageDelta,placeholderId:candidate.placeholderId});
      }catch{
        authority!.invalidate();
        return reject(event);
      }
      event.preventDefault();
      generation++;
      view.updateState(candidate.state);
      publish();
      notify(candidate.state);
      return true;
    }
    function paste(view:EditorView,event:ClipboardEvent){
      const override=plainOverride;plainOverride=false;
      if(!editableNow(view)||override){copied=null;return false;}
      const data=event.clipboardData;
      if(!data||typeof data.getData!=="function")return false;
      const prior=view.state;
      let ticket:string,plain:string,copyTicket:string;
      try{
        if(!Array.from(data.types??[]).includes("text/plain"))return false;
        ticket=data.getData(CUT_MIME);plain=data.getData("text/plain");copyTicket=data.getData(COPY_MIME);
      }catch{return false;}
      const offered=copied;
      copied=null;
      if(offered&&offered.ticket===copyTicket&&offered.plain===plain&&offered.generation===generation){
        const plan=planParagraphPaste(prior,{placeholderId:null});
        if(!plan)return false;
        let next:EditorState;
        try{
          next=prepareParagraphCopy(prior,identity,offered.source,plan);
          if(!editableNow(view)||view.state!==prior)throw new ParagraphAllocationError();
        }catch{return reject(event);}
        event.preventDefault();
        authority!.invalidate();
        generation++;
        view.updateState(next);
        notify(next);
        return true;
      }
      const episode=authority!.inspect(ticket,plain,generation,paragraphIds(prior.doc));
      if(episode===null)return false;
      const plan=planParagraphPaste(prior,episode);
      if(plan===null)return false;
      let next:EditorState;
      try{
        next=prepareParagraphMove(prior,identity,authority!,episode,generation,plan);
        if(!editableNow(view)||view.state!==prior)throw new ParagraphAllocationError();
      }catch{return reject(event);}
      event.preventDefault();
      authority!.consume(ticket);authority!.invalidate();generation++;
      view.updateState(next);
      notify(next);
      return true;
    }
    const draftClipboardProps=authority?{
      transformPasted:neutralizePastedParagraphs,
      handleDOMEvents:{
        copy:copyParagraph,
        cut,
        paste,
        keydown(_view:EditorView,event:KeyboardEvent){
          plainOverride=(event.ctrlKey!==event.metaKey)&&event.shiftKey&&!event.altKey&&
            (event.code==="KeyV"||(event.key??"").toLowerCase()==="v");
          return false;
        },
        keyup(_view:EditorView,event:KeyboardEvent){
          if(event.code==="KeyV"||(event.key??"").toLowerCase()==="v")plainOverride=false;
          return false;
        },
        blur(){plainOverride=false;return false;},
      },
    }:{};
    const view = new EditorView(host.current!, {
      state: EditorState.create({
        doc: initialDoc,
        plugins: [historyPlugin, keymap({ "Mod-z": undo, "Mod-y": redo, "Shift-Mod-z": redo }), keymap(baseKeymap), identity.plugin, ...(authority?[lifecycle]:[])],
      }),
      ...draftClipboardProps,
      editable: () => canEdit.current,
      attributes: {
        "data-part": "editor", role: "textbox", "aria-multiline": "true",
        "aria-label": copy["editor.textLabel"], tabindex: "0", class: "ax-page",
      },
      dispatchTransaction(transaction:Transaction) {
        if (!alive || (transaction.docChanged && (!canEdit.current || !view.editable))) return;
        const prior=view.state;
        let applied: ReturnType<EditorState["applyTransaction"]>;
        try { applied = prior.applyTransaction(transaction); }
        catch (error) {
          if (!(error instanceof ParagraphAllocationError)) throw error;
          callbacks.current.onIdentityFailure?.();
          return;
        }
        if (!applied.transactions.length) return;
        if(authority){
          const pairChanged=changed(prior,applied.state);
          if(pairChanged){generation++;authority.invalidate();copied=null;}
          else if(transaction.getMeta("paste")===true){authority.invalidate();copied=null;}
          view.updateState(applied.state);
          if(pairChanged)notify(applied.state);
        }else{
          view.updateState(applied.state);
          if (applied.transactions.some(t => t.docChanged)) notify(applied.state);
        }
      },
    });
    viewRef.current = view;
    callbacks.current.onLineageReader?.(()=>identity.lineage(view.state));
    callbacks.current.onReady?.(view);
    return () => {
      alive=false;authority?.destroy();copied=null;plainOverride=false;
      viewRef.current = null;
      view.destroy();
      callbacks.current.onDispose?.(view);
    };
  }, []);

  useLayoutEffect(() => {
    viewRef.current?.setProps({ editable: () => editable });
  }, [editable]);

  return (
    <div className="ax-leaf" data-part="leaf" data-profile="literary" data-theme={appearanceTheme}
      style={appearanceSize === undefined ? undefined : { "--ax-page-size": appearanceSize + "px" } as CSSProperties}>
      <span className="ax-leaf-edge ax-leaf-edge--start" data-part="leaf-edge" aria-hidden="true" />
      <div data-part="editor-host" className="ax-column" ref={host} />
      <span className="ax-leaf-edge ax-leaf-edge--end" data-part="leaf-edge" aria-hidden="true" />
    </div>
  );
}
