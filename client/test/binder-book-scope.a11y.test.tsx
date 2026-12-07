import {act,fireEvent,render,screen,within} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {deferred,mockApi} from "./helpers";
import {A,B,K,ids,listPath,reply,rows,tree} from "./chapterRangeFixtures";
const path=`/api/books/${K}/book-scope`;
const dto=(chapter_ids=[...ids])=>({scope:{books:[K]},chapter_ids});
test("native controls, exact DOM order and marker association, focusable inert confirmation",async()=>{
  const pending=deferred<ReturnType<typeof reply>>(),open=vi.fn(),notice=vi.fn();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:()=>pending.promise}]);
  const {container}=render(<Binder tree={tree} locked openChapterId={A} onOpenChapter={open} onChapterPullBackLanded={notice}/>);
  const opener=await screen.findByRole("button",{name:"Select Book"});fireEvent.click(opener);
  const section=screen.getByRole("region",{name:"Whole Book"});
  expect(opener).toHaveAttribute("aria-controls",section.id);expect(opener).toHaveAttribute("aria-expanded","true");
  expect(opener.previousElementSibling).toHaveAttribute("data-part","select-range");
  expect(Array.from(section.children).map(x=>x.tagName)).toEqual(["H3","P","DIV"]);
  expect(section.nextElementSibling).toHaveAttribute("data-part","parts");
  expect(section.nextElementSibling?.nextElementSibling).toHaveAttribute("data-part","chapter-list");
  const confirm=within(section).getByRole("button",{name:"Confirm Book"}),clear=within(section).getByRole("button",{name:"Clear Book"});
  expect(confirm).toHaveFocus();expect(confirm.nextElementSibling).toBe(clear);expect(confirm).toHaveAttribute("type","button");
  for(const id of ids){
    const row=container.querySelector(`[data-chapter-id="${id}"]`)!;
    const marker=row.querySelector('[data-part="range-member"]')!;
    const chapterOpen=row.querySelector('[data-part="chapter-open"]')!;
    expect(marker).toHaveTextContent("In proposed Book selection");expect(marker.querySelector("path")).toHaveAttribute("stroke-dasharray","4 3");
    expect(marker.querySelector("svg")).toHaveAttribute("aria-hidden","true");expect(marker.querySelector("svg")).toHaveAttribute("focusable","false");
    expect(chapterOpen).toHaveAttribute("aria-describedby",marker.id);
  }
  fireEvent.click(confirm);fireEvent.click(confirm);
  expect(confirm).toHaveFocus();expect(confirm).toHaveAttribute("aria-disabled","true");expect(confirm).not.toBeDisabled();
  expect(within(section).getByRole("status")).toHaveTextContent("Checking Book selection…");
  await act(async()=>{pending.resolve(reply(dto()));});
  expect(within(section).getByRole("status")).toHaveTextContent("Book selected. 4 chapters.");
  expect(confirm).toHaveFocus();expect(container.querySelector('[data-part="range-member"] path')).not.toHaveAttribute("stroke-dasharray");
  fireEvent.keyDown(confirm,{key:"Escape",shiftKey:true});expect(section).toBeInTheDocument();
  fireEvent.keyDown(confirm,{key:"Escape"});expect(opener).toHaveFocus();expect(section).not.toBeInTheDocument();
  expect(container.querySelectorAll('[data-part="range-member"]')).toHaveLength(0);
  expect(container.querySelectorAll('[data-part="chapter-open"][aria-describedby]')).toHaveLength(0);
  expect(api.calls.map(x=>x.path)).toEqual([listPath(),path]);expect(open).not.toHaveBeenCalled();expect(notice).not.toHaveBeenCalled();
});
test("changed moves removed control focus only; surviving Clear and outside focus stay",async()=>{
  for(const focus of ["confirm","clear","outside"]){
    const pending=deferred<ReturnType<typeof reply>>();
    mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:()=>pending.promise}]);
    const {unmount}=render(<Binder tree={tree}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));
    const confirm=screen.getByRole("button",{name:"Confirm Book"});
    fireEvent.click(confirm);
    const target=focus==="confirm"?confirm:focus==="clear"?screen.getByRole("button",{name:"Clear Book"}):screen.getByRole("button",{name:"K"});
    target.focus();await act(async()=>{pending.resolve(reply(dto([B])));});
    expect(within(screen.getByRole("region",{name:"Whole Book"})).getByRole("alert")).toHaveTextContent("The chapter list changed. Select the Book again.");
    expect(screen.queryByRole("button",{name:"Confirm Book"})).not.toBeInTheDocument();
    expect(focus==="confirm"?within(screen.getByRole("region",{name:"Whole Book"})).getByRole("button",{name:"Refresh chapters"}):target).toHaveFocus();
    fireEvent.click(screen.getByRole("button",{name:"Clear Book"}));expect(screen.getByRole("button",{name:"Select Book"})).toHaveFocus();unmount();
  }
});
