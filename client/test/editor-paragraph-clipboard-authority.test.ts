import { describe, expect, it, vi } from "vitest";
import { schema } from "../src/editor/model";
import { CUT_MIME, createDraftClipboardAuthority, type CutEpisode } from "../src/editor/paragraphClipboard";

const O="b_000000000002", P="dp_00000000-0000-4000-8000-000000000001";
const J="dp_00000000-0000-4000-8000-000000000005", S="dp_00000000-0000-4000-8000-000000000004";
const nonce="10000000-0000-4000-8000-000000000001", next="10000000-0000-4000-8000-000000000002";
const token="axis-cut-v1:"+nonce;
const paragraph=(id:string,text:string)=>schema.nodes.paragraph.create({block_uid:id},text?schema.text(text):null);
function fixture(ticket=token):CutEpisode {
  return {ticket,nodes:[paragraph(O,"River."),paragraph(P,"Mere.")],ids:[O,P],
    plain:"River.\n\nMere.",afterCutGeneration:1,placeholderId:null,lineageDelta:[
      {kind:"merge",key_id:J,before:{kind:"merge",old_id:J,new_id:O},after:null},
      {kind:"split",key_id:P,before:{kind:"split",old_id:S,new_id:P},after:null},
    ]};
}
const absent=new Set<string>();
describe("D24 private clipboard authority",()=>{
  it("publishes the exact reserved episode, inspects without consuming, then consumes once",()=>{
    const a=createDraftClipboardAuthority({newUuid:()=>nonce});
    const f=fixture();
    expect(CUT_MIME).toBe("application/x-axis-draft-cut");
    expect(a.reserveTicket()).toBe(token);
    expect(a.inspect(token,f.plain,1,absent)).toBeNull();
    a.publish(f);
    const result=a.inspect(token,f.plain,1,absent);
    expect(result).toEqual(f);
    expect(result?.nodes[0]).toBe(f.nodes[0]);
    expect(Object.isFrozen(result?.nodes)).toBe(true);
    expect(a.inspect(token,f.plain,1,absent)).toBe(result);
    a.consume("axis-cut-v1:"+next);
    expect(a.inspect(token,f.plain,1,absent)).toBe(result);
    a.consume(token);
    expect(a.inspect(token,f.plain,1,absent)).toBeNull();
    expect(()=>a.reserveTicket()).toThrow();
  });
  it("rejects missing, malformed, foreign, stale, changed and live-source evidence",()=>{
    const a=createDraftClipboardAuthority({newUuid:()=>nonce});
    const b=createDraftClipboardAuthority({newUuid:()=>next});
    const f=fixture();
    a.reserveTicket();a.publish(f);
    for(const invalid of [undefined,null,"",nonce,token+" ",token.toUpperCase(),token+"\n","axis-cut-v1:"+next])
      expect(a.inspect(invalid,f.plain,1,absent)).toBeNull();
    for(const plain of [null,undefined,"","River.\r\n\r\nMere.","Mere.\n\nRiver."])
      expect(a.inspect(token,plain,1,absent)).toBeNull();
    expect(a.inspect(token,f.plain,2,absent)).toBeNull();
    expect(b.inspect(token,f.plain,1,absent)).toBeNull();
    for(const id of [O,P])expect(a.inspect(token,f.plain,1,new Set([id]))).toBeNull();
    expect(a.inspect(token,f.plain,1,absent)).not.toBeNull();
    expect(()=>b.publish(f)).toThrow();
  });
  it("keeps distinct same-text identities and expires superseded tickets",()=>{
    const mint=vi.fn().mockReturnValueOnce(nonce).mockReturnValueOnce(next).mockReturnValueOnce(nonce);
    const a=createDraftClipboardAuthority({newUuid:mint});
    const f={...fixture(),nodes:[paragraph(O,"He nodded."),paragraph(P,"He nodded.")],plain:"He nodded.\n\nHe nodded."};
    a.reserveTicket();a.publish(f);
    expect(a.inspect(token,f.plain,1,new Set([P]))).toBeNull();
    a.invalidate();
    const second=a.reserveTicket();a.publish({...f,ticket:second,afterCutGeneration:2});
    expect(a.inspect(token,f.plain,2,absent)).toBeNull();
    expect(a.inspect(second,f.plain,2,absent)?.ids).toEqual([O,P]);
    a.invalidate();
    expect(()=>a.reserveTicket()).toThrow();
    expect(a.inspect(second,f.plain,2,absent)).toBeNull();
    a.destroy();
    expect(()=>a.reserveTicket()).toThrow();
  });
  it("fails closed on invalid minting, invalid publication and destroyed reservations",()=>{
    for(const generate of [()=>"",()=>nonce.toUpperCase().replace("a","A")+" ",()=>nonce+"\n",()=>{throw Error("private");}]){
      const a=createDraftClipboardAuthority({newUuid:generate});
      expect(()=>a.reserveTicket()).toThrow("Clipboard authority unavailable");
      expect(()=>a.publish(fixture())).toThrow();
    }
    for(const modify of [
      (f:CutEpisode)=>({...f,ids:[O,O]}),
      (f:CutEpisode)=>({...f,plain:f.plain+"\u0000"}),
      (f:CutEpisode)=>({...f,placeholderId:O}),
      (f:CutEpisode)=>({...f,afterCutGeneration:-1}),
    ]){
      const a=createDraftClipboardAuthority({newUuid:()=>nonce});
      a.reserveTicket();expect(()=>a.publish(modify(fixture()))).toThrow();
      expect(a.inspect(token,fixture().plain,1,absent)).toBeNull();
      expect(()=>a.publish(fixture())).toThrow();
    }
    const a=createDraftClipboardAuthority({newUuid:()=>nonce});
    a.reserveTicket();a.destroy();expect(()=>a.publish(fixture())).toThrow();
  });
  it("uses a separate secure canonical UUID by default",()=>{
    const a=createDraftClipboardAuthority();
    expect(a.reserveTicket()).toMatch(/^axis-cut-v1:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a.reserveTicket()).not.toBe(token);
  });
});
