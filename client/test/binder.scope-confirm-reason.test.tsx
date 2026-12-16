import {act,fireEvent,render,screen,within} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {getScopeConfirmReason} from "../src/binder/scopeConfirmReason";
import {mockApi,deferred} from "./helpers";
import {A,B,K,tree,rows,ids,listPath,rangePath,dto,reply} from "./chapterRangeFixtures";
const bookPath="/api/books/"+K+"/book-scope", partsPath="/api/books/"+K+"/binder-groups";
const bookResult={scope:{books:[K]},chapter_ids:ids};

test("the display-only lookup accepts exactly four pairs",()=>{
  expect(getScopeConfirmReason("range","checking")).toBe("binder.range.confirmReason.checking");
  expect(getScopeConfirmReason("range","confirmed")).toBe("binder.range.confirmReason.confirmed");
  expect(getScopeConfirmReason("book","checking")).toBe("binder.bookScope.confirmReason.checking");
  expect(getScopeConfirmReason("book","confirmed")).toBe("binder.bookScope.confirmReason.confirmed");
  for(const mode of ["range","book","part",null])for(const state of ["editing","changed","failed",null]){
    expect(getScopeConfirmReason(mode,state)).toBeNull();
  }
  expect(getScopeConfirmReason("part","confirmed")).toBeNull();
});
test("range checks and confirmation share one description; inert activation does not re-request",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const req=vi.fn(()=>pending.promise);
  mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},
    {method:"GET",path:partsPath,reply:reply({book_id:K,chapter_ids:ids,token:"a".repeat(64),parts:[]})},
    {method:"GET",path:rangePath(A,A),reply:req}]);
  render(<Binder tree={tree} openChapterId={A} onOpenChapter={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select range"}));
  const confirm=screen.getByRole("button",{name:"Confirm range"});
  expect(confirm).not.toHaveAttribute("aria-describedby");
  confirm.focus();fireEvent.click(confirm);
  expect(confirm).toHaveAttribute("aria-disabled","true");
  expect(confirm).toHaveAccessibleDescription("The chapter range is still being checked.");
  const id=confirm.getAttribute("aria-describedby")!;
  expect(document.getElementById(id)).toHaveAttribute("role","tooltip");
  fireEvent.click(confirm);
  expect(req).toHaveBeenCalledTimes(1);
  await act(async()=>{pending.resolve(reply(dto(A,A,[A])));});
  expect(confirm).toHaveAttribute("aria-describedby",id);
  expect(confirm).toHaveAccessibleDescription("This range is already confirmed. Change the start or end to check a different range.");
  fireEvent.change(screen.getByLabelText("Start chapter"),{target:{value:B}});
  expect(confirm).not.toHaveAttribute("aria-describedby");
  expect(document.getElementById(id)).toBeNull();
  expect(req).toHaveBeenCalledTimes(1);
});
test("Book description is retired on mode replacement before a late response",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const req=vi.fn(()=>pending.promise);
  mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},
    {method:"GET",path:partsPath,reply:reply({book_id:K,chapter_ids:ids,token:"a".repeat(64),parts:[]})},
    {method:"GET",path:bookPath,reply:req}]);
  render(<Binder tree={tree} openChapterId={A} onOpenChapter={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));
  const book=screen.getByRole("region",{name:"Whole Book"});
  const confirm=within(book).getByRole("button",{name:"Confirm Book"});
  confirm.focus();fireEvent.click(confirm);
  expect(confirm).toHaveAccessibleDescription("The Book selection is still being checked.");
  const id=confirm.getAttribute("aria-describedby")!;
  fireEvent.click(screen.getByRole("button",{name:"Select range"}));
  await act(async()=>{pending.resolve(reply(bookResult));});
  expect(document.getElementById(id)).toBeNull();
  expect(screen.getByRole("button",{name:"Confirm range"})).not.toHaveAttribute("aria-describedby");
  expect(req).toHaveBeenCalledTimes(1);
});
