import {fireEvent,render,screen,within} from "@testing-library/react";
import {expect,test} from "vitest";
import {Binder} from "../src/binder/Binder";
import {mockApi,treeA} from "./helpers";
import {list,listPath,endPath,ok} from "./revisionFixtures";
test("end command uses inherited menu drawing and is last",async()=>{
  mockApi([{method:"GET",path:listPath,reply:ok(list)}]);
  const ui=render(<Binder tree={treeA} locked/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});
  fireEvent.click(ui.container.querySelector('[data-part="chapter-menu-trigger"]')!);
  const items=within(screen.getByRole("menu")).getAllByRole("menuitem");
  expect(items.map(i=>i.textContent)).toEqual(["Open chapter","End revision without sending"]);
  expect(items[1]).toHaveClass("ax-binder__menu-item",{exact:true});expect(items[1]).toHaveAttribute("aria-disabled","true");
  expect(items[1].tagName).toBe("BUTTON");expect(items[1]).not.toBeDisabled();
});
test("uncertainty uses exactly the inherited status and retry drawing",async()=>{
  mockApi([{method:"GET",path:listPath,reply:(_,n)=>n?{status:500,body:{error:{code:"internal",message:"Internal error",details:null}}}:ok(list)},{method:"POST",path:endPath,reply:"network"}]);
  const ui=render(<Binder tree={treeA}/>);
  await screen.findByRole("button",{name:"Open Chapter 1"});
  fireEvent.click(ui.container.querySelector('[data-part="chapter-menu-trigger"]')!);
  fireEvent.click(screen.getByRole("menuitem",{name:"End revision without sending"}));
  const retry=await screen.findByRole("button",{name:"Check again"});
  const status=ui.container.querySelector('[data-part="pull-back-failure"]')!;
  expect(status).toHaveClass("ax-binder__pullback-failure","ax-binder__pullback-failure--unsettled",{exact:true});expect(status).toHaveAttribute("role","status");
  expect(status.nextElementSibling).toBe(retry);expect(retry).toHaveClass("ax-button","ax-button--quiet","ax-binder__pullback-check",{exact:true});
  expect(retry.parentElement?.lastElementChild).toBe(retry);
});
