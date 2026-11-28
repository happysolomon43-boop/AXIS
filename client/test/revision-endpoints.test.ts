import {expect,test} from "vitest";
import {listRevisionChapters,endChapterRevision} from "../src/api/endpoints";
import {mockApi} from "./helpers";
import {B,C,V,T1,list,rowC,rowY,guards,success,listPath,endPath,ok} from "./revisionFixtures";
test("selected and guarded end transports are exact",async()=>{
  const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(list)},{method:"POST",path:endPath,reply:ok(success)}]);
  expect(await listRevisionChapters(B)).toEqual(list);
  expect(await endChapterRevision(C,B,guards)).toEqual(success);
  expect(calls.map(c=>[c.method,c.path,c.body])).toEqual([["GET",listPath,undefined],["POST",endPath,guards]]);
});
test("selected list rejects invalid keys, order, identity, token and state",async()=>{
  for(const body of [{...list,extra:true},{chapters:[rowY,rowC]},{chapters:[rowC,rowC]},{chapters:[{...rowC,revision_token:null}]},{chapters:[{...rowC,revision_token:T1.toUpperCase().replace("0001","000G")}]},{chapters:[{...rowC,book_id:"bk_00000000000b"}]},{chapters:[{...rowC,word_count:-1}]},{chapters:[{...rowY,active_version_id:null}]},{chapters:[{...rowY,revision_token:T1}]},{chapters:[{...rowC,revision_token:undefined}]}]){
    const {calls}=mockApi([{method:"GET",path:listPath,reply:ok(body)}]);
    await expect(listRevisionChapters(B)).rejects.toMatchObject({status:200,code:"unreadable",details:null});expect(calls).toHaveLength(1);
  }
});
test("end rejects mismatches and wrong successful status, preserves server and transport errors",async()=>{
  for(const reply of [ok({...success,active_version_id:"ver_00000000000b"}),ok({...success,sync:{state:"in_book",same:false}}),ok({...success,extra:1}),{status:201,body:success}]){
    const {calls}=mockApi([{method:"POST",path:endPath,reply}]);
    await expect(endChapterRevision(C,B,guards)).rejects.toMatchObject({status:reply.status,code:"unreadable",details:null});expect(calls).toHaveLength(1);
  }
  const details={reason:"revision_changed"};
  mockApi([{method:"POST",path:endPath,reply:{status:409,body:{error:{code:"end_revision_conflict",message:"Revision could not be ended",details}}}}]);
  await expect(endChapterRevision(C,B,guards)).rejects.toMatchObject({status:409,code:"end_revision_conflict",details});
  mockApi([{method:"POST",path:endPath,reply:"network"}]);
  await expect(endChapterRevision(C,B,guards)).rejects.toMatchObject({status:0,code:"network"});
});
