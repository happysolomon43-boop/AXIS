import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {expect,test,vi} from "vitest";
import {Binder} from "../src/binder/Binder";
import {createdChapter,deferred,mockApi} from "./helpers";
import {A,B,C,D,E,K,K2,dto,error,inserted,listPath,rangePath,reply,rows,rows2,tree,ids} from "./chapterRangeFixtures";
const path=(book=K)=>`/api/books/${book}/book-scope`;
const scope=(chapter_ids=[...ids],book=K)=>({scope:{books:[book]},chapter_ids});
const opener=()=>screen.getByRole("button",{name:"Select Book"});
const confirm=()=>screen.getByRole("button",{name:"Confirm Book"});
test("whole Book is separate from row navigation and supports owned empty",async()=>{
  for(const list of [rows,[]]){
    const open=vi.fn(),pull=vi.fn(),end=vi.fn();
    const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:list})},{method:"GET",path:path(),reply:reply(scope(list.map(x=>x.id)))}]);
    const {container,unmount}=render(<Binder tree={tree} openChapterId={A} onOpenChapter={open} onChapterPullBackLanded={pull} onChapterRevisionEnded={end}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));
    expect(confirm()).toHaveFocus();expect(screen.getByText(list.length?"4 chapters in this Book.":"No chapters in this Book.")).toBeInTheDocument();
    expect(screen.queryAllByText("In proposed Book selection")).toHaveLength(list.length);
    fireEvent.click(confirm());fireEvent.click(confirm());
    expect(await screen.findByText(list.length?"Book selected. 4 chapters.":"Book selected. No chapters.")).toBeInTheDocument();
    expect(confirm()).toHaveFocus();expect(confirm()).toHaveAttribute("aria-disabled","true");
    expect(screen.queryAllByText("In selected Book")).toHaveLength(list.length);
    if(list.length){
      const current=container.querySelector(`[data-chapter-id="${A}"] [data-part="chapter-open"]`)!;
      expect(current).toHaveAttribute("aria-current","true");expect(current).toHaveAttribute("data-selected","true");
    }else{
      expect(screen.getByRole("button",{name:"Add the first scene"})).toBeInTheDocument();
      expect(screen.queryByRole("button",{name:"Select range"})).not.toBeInTheDocument();
    }
    expect(api.calls.map(c=>c.path)).toEqual([listPath(),path()]);
    expect(open).not.toHaveBeenCalled();expect(pull).not.toHaveBeenCalled();expect(end).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Clear Book"}));expect(opener()).toHaveFocus();
    unmount();
  }
});
test("explicit retry, changed Clear and Refresh, no automatic reopening",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const replies=[error(500,"internal","Internal error"),reply(scope()),reply(scope([B,C])),pending.promise,reply(scope(inserted.map(x=>x.id)))];
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>reply({chapters:n===0?rows:inserted})},{method:"GET",path:path(),reply:(_c,n)=>replies[n]}]);
  render(<Binder tree={tree}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
  expect(await screen.findByText("The Book selection could not be checked.")).toHaveAttribute("role","alert");
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));expect(await screen.findByText("Book selected. 4 chapters.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Clear Book"}));fireEvent.click(opener());fireEvent.click(confirm());
  expect(await screen.findByText("The chapter list changed. Select the Book again.")).toHaveAttribute("role","alert");
  expect(screen.queryAllByText("In proposed Book selection")).toHaveLength(0);
  const before=api.calls.length;fireEvent.click(screen.getByRole("button",{name:"Clear Book"}));fireEvent.click(opener());
  expect(api.calls).toHaveLength(before);
  fireEvent.click(confirm());fireEvent.click(confirm());expect(screen.getByText("Checking Book selection…")).toBeInTheDocument();
  await act(async()=>{pending.resolve(reply(scope([B,C])));});
  const refresh=await within(screen.getByRole("region",{name:"Whole Book"})).findByRole("button",{name:"Refresh chapters"});expect(refresh).toHaveFocus();
  fireEvent.click(refresh);expect(screen.getByRole("button",{name:"K"})).toHaveFocus();
  await screen.findByRole("button",{name:"Select Book"});expect(screen.queryByRole("region",{name:"Whole Book"})).not.toBeInTheDocument();
  fireEvent.click(opener());expect(screen.getByText("5 chapters in this Book.")).toBeInTheDocument();
  fireEvent.click(confirm());expect(await screen.findByText("Book selected. 5 chapters.")).toBeInTheDocument();
  expect(api.calls.filter(c=>c.path===path())).toHaveLength(5);expect(api.calls.filter(c=>c.path===listPath())).toHaveLength(2);
});
test("loading, failure, released/locked, collapse, hide and cross-mode cancellation",async()=>{
  const list=deferred<ReturnType<typeof reply>>(),pending=deferred<ReturnType<typeof reply>>();
  const released={...tree,books:tree.books.map(x=>({...x,status:"released" as const}))};
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>n===0?list.promise:reply({chapters:rows})},
    {method:"GET",path:listPath(K2),reply:reply({chapters:rows2})},{method:"GET",path:path(),reply:()=>pending.promise}]);
  const {rerender}=render(<Binder tree={released} locked/>);
  expect(screen.queryByRole("button",{name:"Select Book"})).not.toBeInTheDocument();
  await act(async()=>{list.resolve(error(500,"internal","Internal error"));});
  expect(await screen.findByText("The chapters could not be read.")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Select Book"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
  fireEvent.click(screen.getByRole("button",{name:"Select range"}));
  expect(screen.getByLabelText("Start chapter")).toHaveFocus();expect(screen.queryByRole("region",{name:"Whole Book"})).not.toBeInTheDocument();
  await act(async()=>{pending.resolve(reply(scope()));});
  expect(screen.getByRole("region",{name:"Chapter range"})).toBeInTheDocument();
  fireEvent.click(opener());expect(confirm()).toHaveFocus();expect(screen.queryByRole("region",{name:"Chapter range"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"K2"}));
  const second=await waitFor(()=>{const book=screen.getByRole("button",{name:"K2"}).parentElement!;expect(within(book).getByRole("button",{name:"Select Book"})).toBeInTheDocument();return book;});
  fireEvent.click(within(second).getByRole("button",{name:"Select Book"}));
  expect(screen.getByText("1 chapter in this Book.")).toBeInTheDocument();expect(confirm()).toHaveFocus();
  fireEvent.click(screen.getByRole("button",{name:"K2"}));expect(screen.queryByRole("region",{name:"Whole Book"})).not.toBeInTheDocument();
  rerender(<Binder tree={released} locked visible={false}/>);
  expect(screen.queryByRole("button",{name:"Select Book"})).not.toBeInTheDocument();
  expect(api.calls.filter(c=>c.path===path())).toHaveLength(1);
});
test("silent admitted catalogue changes include empty transitions",async()=>{
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>reply({chapters:n===0?rows:[]})},{method:"GET",path:path(),reply:reply(scope())}]);
  const {rerender}=render(<Binder tree={tree} refreshToken={0}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
  await screen.findByText("Book selected. 4 chapters.");
  rerender(<Binder tree={tree} refreshToken={1}/>);
  expect(await screen.findByText("The chapter list changed. Select the Book again.")).toBeInTheDocument();
  expect(within(screen.getByRole("region",{name:"Whole Book"})).getByRole("button",{name:"Refresh chapters"})).toHaveFocus();
  expect(screen.getByRole("button",{name:"Add the first scene"})).toBeInTheDocument();
  expect(screen.queryAllByText("In selected Book")).toHaveLength(0);
  expect(api.calls.filter(c=>c.path===path())).toHaveLength(1);
});

test("first scene reconciles an active empty Book scope with the actual admitted vector, including a lost POST response",async()=>{
  for(const lost of [false,true]){
    const write=deferred<ReturnType<typeof reply>|"network">(), reread=deferred<ReturnType<typeof reply>>();
    const onOpen=vi.fn();
    const version={...createdChapter.version,chapter_id:A};
    const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>n===0?reply({chapters:[]}):reread.promise},
      {method:"GET",path:path(),reply:reply(scope([]))},
      {method:"POST",path:`/api/books/${K}/chapters`,reply:()=>write.promise}]);
    const {unmount}=render(<Binder tree={tree} onOpenChapter={onOpen}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
    await screen.findByText("Book selected. No chapters.");
    const add=screen.getByRole("button",{name:"Add the first scene"});
    fireEvent.click(add);fireEvent.click(add);
    await act(async()=>{write.resolve(lost?"network":reply({chapter:{id:A,book_id:K,order_key:"0000001000"},version},201));});
    expect(screen.getByText("Book selected. No chapters.")).toBeInTheDocument();
    expect(add).toHaveAttribute("aria-disabled","true");
    await act(async()=>{reread.resolve(reply({chapters:[{...rows[1],order_key:"0000001000"}]}));});
    expect(await screen.findByText("The chapter list changed. Select the Book again.")).toHaveAttribute("role","alert");
    expect(screen.queryAllByText("In selected Book")).toHaveLength(0);
    expect(within(screen.getByRole("region",{name:"Whole Book"})).getByRole("button",{name:"Refresh chapters"})).toHaveFocus();
    expect(api.calls.map(c=>[c.method,c.path])).toEqual([["GET",listPath()],["GET",path()],["POST",`/api/books/${K}/chapters`],["GET",listPath()]]);
    expect(onOpen.mock.calls).toEqual(lost?[]:[[A]]);
    unmount();
  }
});
test("empty selected Book clears on failed reconciliation and cannot be revived by a late confirmation",async()=>{
  const pending=deferred<ReturnType<typeof reply>>(), reread=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>n===0?reply({chapters:[]}):reread.promise},
    {method:"GET",path:path(),reply:()=>pending.promise},
    {method:"POST",path:`/api/books/${K}/chapters`,reply:"network"}]);
  render(<Binder tree={tree}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
  fireEvent.click(screen.getByRole("button",{name:"Add the first scene"}));
  await waitFor(()=>expect(api.calls).toHaveLength(4));
  await act(async()=>{reread.resolve(error(500,"internal","Internal error"));});
  expect(await screen.findByText("The chapters could not be read.")).toBeInTheDocument();
  await act(async()=>{pending.resolve(reply(scope([])));});
  expect(screen.queryByRole("region",{name:"Whole Book"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Select Book"})).not.toBeInTheDocument();
});
test("empty scope is invalidated by admitted refreshToken membership, not by a failed silent read",async()=>{
  const api=mockApi([{method:"GET",path:listPath(),reply:(_c,n)=>n===0?reply({chapters:[]}):n===1?error(500,"internal","Internal error"):reply({chapters:[rows[1]]})},
    {method:"GET",path:path(),reply:reply(scope([]))}]);
  const {rerender}=render(<Binder tree={tree} refreshToken={0}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Select Book"}));fireEvent.click(confirm());
  await screen.findByText("Book selected. No chapters.");
  rerender(<Binder tree={tree} refreshToken={1}/>);
  await waitFor(()=>expect(api.calls).toHaveLength(3));
  expect(screen.getByText("Book selected. No chapters.")).toBeInTheDocument();
  rerender(<Binder tree={tree} refreshToken={2}/>);
  expect(await screen.findByText("The chapter list changed. Select the Book again.")).toBeInTheDocument();
  expect(api.calls.filter(c=>c.path===path())).toHaveLength(1);
});
