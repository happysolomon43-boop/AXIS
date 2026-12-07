import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Binder } from "../src/binder/Binder";
import { deferred, mockApi } from "./helpers";
import { A,B,C,D,K,tree,rows,ids,listPath,rangePath,reply,error,dto } from "./chapterRangeFixtures";
const path="/api/books/"+K+"/binder-groups";
const token="a".repeat(64), next="b".repeat(64);
const empty={book_id:K,chapter_ids:ids,parts:[],token};
const created={...empty,token:next,parts:[{id:"part_000000000001",name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false}]};
const region=()=>within(screen.getByRole("region",{name:"Parts"}));
async function selectRange(){
  fireEvent.click(await screen.findByRole("button",{name:"Select range"}));
  fireEvent.change(screen.getByLabelText("Start chapter"),{target:{value:B}});
  fireEvent.change(screen.getByLabelText("End chapter"),{target:{value:A}});
  fireEvent.click(screen.getByRole("button",{name:"Confirm range"}));
  await screen.findByText("2 chapters selected.");
}
test("confirmed range admits one exact create; raw name normalization and pending guards",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const open=vi.fn();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:reply(empty)},
    {method:"GET",path:rangePath(B,A),reply:reply(dto(B,A,[B,A]))},{method:"PUT",path,reply:()=>pending.promise}]);
  render(<Binder tree={tree} onOpenChapter={open}/>);
  await screen.findByText("No Parts yet.");
  expect(region().getByRole("button",{name:"Create Part"})).toHaveAttribute("aria-disabled","true");
  await selectRange();
  fireEvent.click(region().getByRole("button",{name:"Create Part"}));
  const name=region().getByLabelText("Part name");
  expect(name).toHaveFocus();
  fireEvent.submit(name.closest("form")!);
  expect(region().getByText("Enter a Part name of 1 to 200 characters on one line.")).toHaveAttribute("role","alert");
  fireEvent.change(name,{target:{value:"  Part One  "}});
  fireEvent.submit(name.closest("form")!);
  fireEvent.submit(name.closest("form")!);
  expect(name).toHaveAttribute("readonly");
  expect(region().getByText("Saving Part change…")).toBeInTheDocument();
  expect(api.partsCalls.map(c=>[c.method,c.body])).toEqual([["GET",undefined],["PUT",{base_token:token,action:"create",name:"Part One",first_chapter_id:B,last_chapter_id:A}]]);
  await act(async()=>{pending.resolve(reply(created));});
  await screen.findByText("Part created.");
  expect(screen.queryByLabelText("Part name")).not.toBeInTheDocument();
  expect(screen.getByText("2 chapters selected.")).toBeInTheDocument();
  expect(open).not.toHaveBeenCalled();
});
test("read failure and vector mismatch require explicit refresh; no auto reread",async()=>{
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:(_c,n)=>n===0?error(500,"internal","Internal error"):n===1?reply({...empty,chapter_ids:[B,A,C]}):reply(empty)}]);
  render(<Binder tree={tree}/>);
  expect(await screen.findByText("Parts could not be read.")).toHaveAttribute("role","alert");
  fireEvent.click(region().getByRole("button",{name:"Refresh Parts"}));
  expect(await screen.findByText("The chapter list or Parts changed. Refresh Parts.")).toHaveAttribute("role","alert");
  fireEvent.click(region().getByRole("button",{name:"Refresh chapters"}));
  await screen.findByText("The chapter list or Parts changed. Refresh Parts.");
  expect(api.partsCalls).toHaveLength(2);
  fireEvent.click(region().getByRole("button",{name:"Refresh Parts"}));
  await screen.findByText("No Parts yet.");
  expect(api.partsCalls).toHaveLength(3);
});
test("uncertain write preserves exact raw name, explicit read cannot infer settlement",async()=>{
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:reply(empty)},
    {method:"GET",path:rangePath(B,A),reply:reply(dto(B,A,[B,A]))},{method:"PUT",path,reply:"network"}]);
  render(<Binder tree={tree}/>);
  await screen.findByText("No Parts yet.");await selectRange();
  fireEvent.click(region().getByRole("button",{name:"Create Part"}));
  const input=region().getByLabelText("Part name");
  fireEvent.change(input,{target:{value:"  Unapplied  "}});fireEvent.submit(input.closest("form")!);
  expect(await screen.findByText("The Part change could not be confirmed. Refresh Parts.")).toHaveAttribute("role","alert");
  expect(region().getByText("Unapplied Part name")).toBeInTheDocument();
  expect(region().getByText("Unapplied",{normalizer:s=>s.trim()})).toBeInTheDocument();
  fireEvent.click(region().getByRole("button",{name:"Refresh Parts"}));await screen.findByText("No Parts yet.");
  fireEvent.click(region().getByRole("button",{name:"Create Part"}));
  expect(region().getByLabelText("Part name")).toHaveValue("  Unapplied  ");
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET","PUT","GET"]);
});

const refusalCases=[
  error(400,"validation_failed","Request validation failed",{errors:[{path:"name",message:"bad"}]}),
  error(400,"validation_failed","Request could not be parsed"),
  error(401,"auth_required","Missing or invalid X-Axis-User header"),
  error(413,"payload_too_large","Request body too large"),
  error(415,"unsupported_media_type","Content-Type must be application/json"),
];
const changedCases=[
  ...["catalogue_changed","overlap","invalid_bounds"].map(reason=>error(409,"binder_group_conflict","Part change could not be applied",{reason})),
  ...["Book not found","Chapter not found","Part not found"].map(message=>error(404,"not_found",message)),
];
const uncertainCases=[
  error(500,"internal","Internal error"),
  error(409,"binder_group_conflict","Part change could not be applied",{reason:"catalogue_changed",extra:true}),
  error(404,"not_found","Unknown resource"),
  error(400,"validation_failed","Request validation failed",{errors:[{path:"name",message:4}]}),
  reply(created), // unchanged token and row
  reply({...created,token:"c".repeat(64)}), // changed token without expected rename
  reply({...created,token:"c".repeat(64),parts:[{...created.parts[0],name:"Different"}]}),
  reply({...created,token:"c".repeat(64),parts:[{...created.parts[0],name:"Edited"}]},201),
];
test.each([
  ...refusalCases.map(response=>({response,state:"refused"})),
  ...changedCases.map(response=>({response,state:"changed"})),
  ...uncertainCases.map(response=>({response,state:"unconfirmed"})),
])("rename exact settlement matrix: $state / $response.status",async({response,state})=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},
    {method:"GET",path,reply:reply(created)},{method:"PUT",path,reply:()=>pending.promise}]);
  render(<Binder tree={tree}/>);
  const rename=await screen.findByRole("button",{name:"Rename Part One"});
  fireEvent.click(rename);const input=region().getByLabelText("Part name");
  fireEvent.change(input,{target:{value:"  Edited  "}});fireEvent.submit(input.closest("form")!);
  expect(input).toHaveAttribute("readonly");
  fireEvent.keyDown(input,{key:"Escape"});expect(input).toBeInTheDocument();
  fireEvent.click(region().getByRole("button",{name:"Refresh Parts"}));
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET","PUT"]);
  await act(async()=>pending.resolve(response));
  const expected=state==="refused"?"The Part change was refused.":state==="changed"?"The chapter list or Parts changed. Refresh Parts.":"The Part change could not be confirmed. Refresh Parts.";
  expect(await screen.findByText(expected)).toHaveAttribute("role","alert");
  if(state==="refused"){
    expect(input).toHaveValue("  Edited  ");expect(input).not.toHaveAttribute("readonly");
    expect(rename).toBeInTheDocument();
    fireEvent.click(region().getByRole("button",{name:"Cancel"}));expect(rename).toHaveFocus();
  }else{
    expect(input).not.toBeInTheDocument();expect(rename).not.toBeInTheDocument();
    expect(region().getByText("Unapplied Part name")).toBeInTheDocument();
    expect(region().getByText("Edited",{normalizer:s=>s.trim()})).toBeInTheDocument();
    expect(region().queryByRole("button",{name:"Refresh chapters"})).not.toBeInTheDocument();
  }
  fireEvent.click(region().getByRole("button",{name:"Refresh Parts"}));await screen.findByText("1 Part.");
  expect(screen.queryByText("Part renamed.")).not.toBeInTheDocument();
  if(state!=="refused"){
    fireEvent.click(region().getByRole("button",{name:"Discard name"}));
    fireEvent.click(screen.getByRole("button",{name:"Rename Part One"}));
    expect(region().getByLabelText("Part name")).toHaveValue("Part One");
  }
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET","PUT","GET"]);
});
test("unchanged normalized rename is local and owner switch fences a pending mutation",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:reply(created)},
    {method:"PUT",path,reply:()=>pending.promise}]);
  const {rerender}=render(<Binder tree={tree}/>);
  let rename=await screen.findByRole("button",{name:"Rename Part One"});
  fireEvent.click(rename);let input=region().getByLabelText("Part name");
  fireEvent.change(input,{target:{value:" Part One "}});fireEvent.submit(input.closest("form")!);
  expect(input).not.toBeInTheDocument();expect(rename).toHaveFocus();expect(api.partsCalls.map(c=>c.method)).toEqual(["GET"]);
  fireEvent.click(rename);input=region().getByLabelText("Part name");fireEvent.change(input,{target:{value:"Old owner"}});
  fireEvent.submit(input.closest("form")!);
  rerender(<Binder tree={{...tree,series:{...tree.series,owner_id:"usr_bb"}}}/>);
  await screen.findByText("1 Part.");
  const newRename=screen.getByRole("button",{name:"Rename Part One"});newRename.focus();
  await act(async()=>pending.resolve(reply({...created,token:"c".repeat(64),parts:[{...created.parts[0],name:"Old owner"}]})));
  expect(newRename).toHaveFocus();expect(screen.queryByText("Part renamed.")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Part name")).not.toBeInTheDocument();
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET","PUT","GET"]);
});
