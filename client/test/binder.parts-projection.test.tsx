import {act,fireEvent,render,screen,within} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import type {PartCatalogue} from "../src/api/types";
import {mockApi,deferred} from "./helpers";
import {A,B,C,D,K,tree,rows,ids,listPath,rangePath,dto,reply} from "./chapterRangeFixtures";
const path="/api/books/"+K+"/binder-groups", bookPath="/api/books/"+K+"/book-scope";
const P1="part_000000000001",P2="part_000000000002";
const first={id:P1,name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false};
const second={id:P2,name:"Part Two",first_chapter_id:C,last_chapter_id:D,collapsed:false};
const cat:PartCatalogue={book_id:K,chapter_ids:ids,token:"a".repeat(64),parts:[first,second]};
const weighted=rows.map((r,i)=>({...r,word_count:[10,20,3,7][i]}));
const collapsed={...cat,token:"b".repeat(64),parts:[{...first,collapsed:true},second]};
const expanded={...cat,token:"c".repeat(64)};
const renamed={...cat,token:"d".repeat(64),parts:[{...first,name:"Opening"},second]};
const ungrouped={...cat,token:"e".repeat(64),parts:[second]};
const row=(root:ParentNode,id:string)=>root.querySelector<HTMLElement>('[data-chapter-id="'+id+'"]')!;
const opener=(root:ParentNode,id:string)=>row(root,id).querySelector<HTMLButtonElement>('[data-part="chapter-open"]')!;
const header=(root:ParentNode,id:string)=>root.querySelector<HTMLElement>('[data-part-id="'+id+'"]')!;
const partsRegion=()=>within(screen.getByRole("region",{name:"Parts"}));
test("exact counts, metadata refresh, stable flat row identity, collapse/reopen, rename and ungroup",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const replies=[pending.promise,reply(expanded),reply(renamed),reply(ungrouped)];
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>reply({chapters:n===0?weighted:weighted.map(r=>r.id===A?{...r,word_count:25}:r)})},
    {method:"GET",path,reply:reply(cat)},{method:"PUT",path,reply:(_c,n)=>replies[n]}]);
  const onOpen=vi.fn(),onPull=vi.fn(),onEnd=vi.fn();
  const {container,rerender}=render(<Binder tree={tree} openChapterId={A} refreshToken={0} onOpenChapter={onOpen} onChapterPullBackLanded={onPull} onChapterRevisionEnded={onEnd}/>);
  await screen.findByText("2 Parts.");
  const before=ids.map(id=>row(container,id));
  const list=container.querySelector('[data-part="chapter-list"]')!;
  expect(Array.from(list.children).map(el=>el.getAttribute("data-part-id")??el.getAttribute("data-chapter-id"))).toEqual([P1,B,A,P2,C,D]);
  expect(within(header(container,P1)).getByText("30 words")).toBeInTheDocument();
  expect(within(header(container,P1)).getByText("2 chapters")).toBeInTheDocument();
  expect(within(header(container,P2)).getByText("10 words")).toBeInTheDocument();
  rerender(<Binder tree={tree} openChapterId={A} refreshToken={1} onOpenChapter={onOpen} onChapterPullBackLanded={onPull} onChapterRevisionEnded={onEnd}/>);
  await screen.findByText("35 words");expect(api.partsCalls).toHaveLength(1);
  const collapse=screen.getByRole("button",{name:"Collapse Part One"});
  opener(container,A).focus();fireEvent.click(collapse);
  expect(row(container,A)).not.toHaveAttribute("hidden");
  expect(partsRegion().getByText("Saving Part change…")).toBeInTheDocument();
  await act(async()=>{pending.resolve(reply(collapsed));});
  await screen.findByText("Part collapsed.");
  expect(screen.getByRole("button",{name:"Expand Part One"})).toHaveFocus();
  expect(row(container,A)).toHaveAttribute("hidden");expect(row(container,A)).toHaveAttribute("inert");
  expect(opener(container,A)).toHaveAttribute("aria-current","true");expect(opener(container,A)).toHaveAttribute("data-selected","true");
  fireEvent.click(screen.getByRole("button",{name:"Expand Part One"}));await screen.findByText("Part expanded.");
  expect(row(container,A)).not.toHaveAttribute("hidden");expect(row(container,A)).not.toHaveAttribute("inert");
  const rename=screen.getByRole("button",{name:"Rename Part One"});
  rename.focus();fireEvent.click(rename);
  const input=partsRegion().getByLabelText("Part name");expect(input).toHaveValue("Part One");expect(input).toHaveFocus();
  fireEvent.change(input,{target:{value:"Opening"}});fireEvent.submit(input.closest("form")!);
  await screen.findByText("Part renamed.");expect(screen.getByRole("button",{name:"Collapse Opening"})).toHaveFocus();
  const ungroup=screen.getByRole("button",{name:"Ungroup Opening"});ungroup.focus();fireEvent.click(ungroup);
  await screen.findByText("Part ungrouped.");expect(screen.getByRole("button",{name:"K"})).toHaveFocus();
  expect(header(container,P1)).toBeNull();expect(header(container,P2)).toBeInTheDocument();
  expect(before.every((r,i)=>r===row(container,ids[i]))).toBe(true);
  expect(api.partsCalls.map(c=>[c.method,c.body])).toEqual([
    ["GET",undefined],["PUT",{base_token:cat.token,action:"set_collapsed",part_id:P1,collapsed:true}],
    ["PUT",{base_token:collapsed.token,action:"set_collapsed",part_id:P1,collapsed:false}],
    ["PUT",{base_token:expanded.token,action:"rename",part_id:P1,name:"Opening"}],
    ["PUT",{base_token:renamed.token,action:"ungroup",part_id:P1}]]);
  expect(onOpen).not.toHaveBeenCalled();expect(onPull).not.toHaveBeenCalled();expect(onEnd).not.toHaveBeenCalled();
});
test("active scope phases expose collapsed members without Part requests",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:weighted})},
    {method:"GET",path,reply:reply({...collapsed,parts:[collapsed.parts[0],{...second,collapsed:true}]})},
    {method:"GET",path:bookPath,reply:()=>pending.promise},{method:"GET",path:rangePath(B,A),reply:reply(dto(B,A,[B,A]))}]);
  const open=vi.fn();
  const {container}=render(<Binder tree={tree} openChapterId={A} onOpenChapter={open}/>);
  await screen.findByText("2 Parts.");expect(ids.every(id=>row(container,id).hidden)).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"Select Book"}));
  expect(ids.every(id=>!row(container,id).hidden)).toBe(true);
  expect(screen.getByRole("button",{name:"Collapse Part One"})).toHaveAttribute("aria-disabled","true");
  expect(partsRegion().getByText("Clear the selection to change Part collapse.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Confirm Book"}));
  expect(screen.getByText("Checking Book selection…")).toBeInTheDocument();
  await act(async()=>{pending.resolve(reply({scope:{books:[K]},chapter_ids:ids}));});
  expect(screen.getAllByText("In selected Book")).toHaveLength(4);
  fireEvent.click(screen.getByRole("button",{name:"Select range"}));
  fireEvent.change(screen.getByLabelText("Start chapter"),{target:{value:B}});
  fireEvent.change(screen.getByLabelText("End chapter"),{target:{value:A}});
  fireEvent.click(screen.getByRole("button",{name:"Confirm range"}));
  await screen.findByText("2 chapters selected.");
  expect(ids.every(id=>!row(container,id).hidden)).toBe(true);
  await act(async()=>opener(container,B).focus());fireEvent.keyDown(opener(container,B),{key:"ArrowDown"});
  expect(opener(container,A)).toHaveFocus();expect(opener(container,A)).toHaveAttribute("data-selected","true");
  fireEvent.click(screen.getByRole("button",{name:"Clear range"}));
  expect(ids.every(id=>row(container,id).hidden)).toBe(true);
  expect(opener(container,A)).toHaveAttribute("aria-current","true");expect(opener(container,A)).toHaveAttribute("data-selected","true");
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET"]);expect(open).not.toHaveBeenCalled();
});
test("visible traversal skips hidden members without wrapping; released grouping allowed but lock prevents writes",async()=>{
  const released={...tree,books:tree.books.map(b=>({...b,status:"released" as const}))};
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:weighted})},{method:"GET",path,reply:reply(collapsed)}]);
  const {container,rerender}=render(<Binder tree={released} openChapterId={A} locked/>);
  await screen.findByText("2 Parts.");
  const expand=screen.getByRole("button",{name:"Expand Part One"});
  expect(expand).toHaveAttribute("aria-disabled","true");fireEvent.click(expand);expect(api.partsCalls).toHaveLength(1);
  await act(async()=>opener(container,C).focus());fireEvent.keyDown(opener(container,C),{key:"ArrowUp"});expect(opener(container,C)).toHaveFocus();
  fireEvent.keyDown(opener(container,C),{key:"ArrowDown"});expect(opener(container,D)).toHaveFocus();
  expect(opener(container,D)).toHaveAttribute("data-selected","true");expect(opener(container,A)).toHaveAttribute("aria-current","true");
  rerender(<Binder tree={released} openChapterId={A}/>);expect(expand).not.toHaveAttribute("aria-disabled","true");
});
