import {act,fireEvent,render,screen} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {mockApi,deferred} from "./helpers";
import {A,B,C,K,tree,rows,ids,listPath,reply} from "./chapterRangeFixtures";

const path="/api/books/"+K+"/binder-groups", P="part_000000000001";
const catalogue={book_id:K,chapter_ids:ids,token:"a".repeat(64),
  parts:[{id:P,name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false}]};
const marker=(container:HTMLElement,id:string)=>container.querySelector(`[data-chapter-id="${id}"] [data-part=part-member]`);
test("explicit selection renders exact markers, does not open a chapter, and restores focus",async()=>{
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:reply(catalogue)}]);
  const opened=vi.fn(), {container}=render(<Binder tree={tree} openChapterId={A} onOpenChapter={opened}/>);
  const select=await screen.findByRole("button",{name:"Select Part: Part One"});
  select.focus();
  fireEvent.click(select);
  const panel=screen.getByRole("region",{name:"Part selection: Part One"});
  expect(select).toHaveAttribute("aria-controls",panel.id);
  expect(select).toHaveFocus();
  expect(marker(container,B)).toHaveTextContent("Part candidate");
  expect(marker(container,A)).toHaveTextContent("Part candidate");
  expect(marker(container,C)).toBeNull();
  expect(api.partsCalls).toHaveLength(1);
  fireEvent.click(screen.getByRole("button",{name:"Confirm Part"}));
  await screen.findByText("2 chapters selected.");
  expect(marker(container,A)).toHaveTextContent("Part selection");
  expect(marker(container,A)?.parentElement?.querySelector('[aria-current="true"]')).not.toBeNull();
  expect(screen.getByRole("button",{name:"Confirm Part"})).toHaveAttribute("aria-disabled","true");
  fireEvent.click(screen.getByRole("button",{name:"Clear Part"}));
  expect(select).toHaveFocus();
  expect(marker(container,A)).toBeNull();
  expect(api.partsCalls.map(r=>r.method)).toEqual(["GET","GET"]);
  expect(opened).not.toHaveBeenCalled();
});
test("a fresh missing Part removes markers and focuses Clear without changing the old chapter",async()=>{
  const late=deferred<ReturnType<typeof reply>>();
  mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:(_c,n)=>n===0?reply(catalogue):late.promise}]);
  const {container}=render(<Binder tree={tree} openChapterId={A} onOpenChapter={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Part: Part One"}));
  const confirm=screen.getByRole("button",{name:"Confirm Part"});
  confirm.focus();fireEvent.click(confirm);
  expect(confirm).toHaveFocus();
  await act(async()=>{late.resolve(reply({...catalogue,parts:[]}));});
  expect(await screen.findByText("This Part changed. Select it again.")).toHaveAttribute("role","alert");
  expect(screen.getByRole("button",{name:"Clear Part"})).toHaveFocus();
  expect(marker(container,A)).toBeNull();
});
