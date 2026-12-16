import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { Binder } from "../src/binder/Binder";
import { copy } from "../src/copy";
import { partReasonBinding } from "../src/binder/PartReasonButton";
import { deferred,mockApi } from "./helpers";
import { A,B,K,tree,rows,ids,listPath,rangePath,reply,dto } from "./chapterRangeFixtures";

const path="/api/books/"+K+"/binder-groups";
const token="a".repeat(64), next="b".repeat(64), partId="part_000000000001";
const catalogue={book_id:K,chapter_ids:ids,parts:[{id:partId,name:"Part One",first_chapter_id:B,last_chapter_id:A,collapsed:false}],token};
const create=()=>within(screen.getByRole("region",{name:"Parts"})).getByRole("button",{name:"Create Part"});
const toggler=()=>screen.getByRole("button",{name:/^(Collapse|Expand) Part One$/});
const rename=()=>screen.getByRole("button",{name:"Rename Part One"});
const ungroup=()=>screen.getByRole("button",{name:"Ungroup Part One"});

test("reason projection keeps an exact inline notice but doesn't describe the wrong guard",()=>{
  const notice={id:"scope",text:copy["binder.parts.clearScope"]};
  const busy=copy["binder.parts.busy"];
  expect(partReasonBinding(false,notice.text,"tooltip",notice)).toBeNull();
  expect(partReasonBinding(true,null,"tooltip",notice)).toBeNull();
  expect(partReasonBinding(true,notice.text,"tooltip",notice)).toEqual({reason:notice.text,descriptionId:"scope"});
  expect(partReasonBinding(true,busy,"tooltip",notice)).toEqual({reason:busy,descriptionId:"tooltip"});
});

test("live Part and Create anchors retain original descriptions, action guards and focus; no stale tooltip after Book hides",async()=>{
  const pending=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:listPath(),reply:reply({chapters:rows})},{method:"GET",path,reply:reply(catalogue)},
    {method:"GET",path:rangePath(B,A),reply:reply(dto(B,A,[B,A]))},{method:"PUT",path,reply:()=>pending.promise}]);
  render(<Binder tree={tree}/>);
  await screen.findByText("1 Part.");
  expect(create()).toHaveAccessibleDescription(copy["binder.parts.missingRange"]);
  expect(toggler()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(create());expect(api.partsCalls.map(c=>c.method)).toEqual(["GET"]);

  fireEvent.click(screen.getByRole("button",{name:"Select range"}));
  fireEvent.change(screen.getByLabelText("Start chapter"),{target:{value:B}});
  fireEvent.change(screen.getByLabelText("End chapter"),{target:{value:A}});
  fireEvent.click(screen.getByRole("button",{name:"Confirm range"}));
  await screen.findByText("2 chapters selected.");
  expect(create()).toHaveAccessibleDescription(copy["binder.parts.overlap"]);
  expect(toggler()).toHaveAccessibleDescription(copy["binder.parts.clearScope"]);
  const inline=toggler().getAttribute("aria-describedby")!;
  expect(document.getElementById(inline)).toHaveAttribute("data-part","parts-collapse-reason");
  act(()=>toggler().focus());expect(screen.getByRole("tooltip")).toHaveTextContent(copy["binder.parts.clearScope"]);
  fireEvent.click(toggler());expect(api.partsCalls).toHaveLength(1);

  fireEvent.click(rename());
  expect(toggler()).toHaveAccessibleDescription(copy["binder.parts.busy"]);
  expect(toggler()).not.toHaveAttribute("aria-describedby",inline);
  expect(document.getElementById(inline)).toBeVisible();
  fireEvent.keyDown(screen.getByLabelText("Part name"),{key:"Escape"});
  expect(toggler()).toHaveAttribute("aria-describedby",inline);
  const button=document.querySelector<HTMLButtonElement>('[data-part="range-clear"]')!;
  fireEvent.click(button);
  expect(toggler()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(toggler());
  expect(api.partsCalls.map(c=>c.method)).toEqual(["GET","PUT"]);
  expect(rename()).toHaveAccessibleDescription(copy["binder.parts.busy"]);
  act(()=>ungroup().focus());
  expect(screen.getByRole("tooltip")).toHaveTextContent(copy["binder.parts.busy"]);
  const busyId=ungroup().getAttribute("aria-describedby")!;
  fireEvent.click(ungroup());expect(api.partsCalls).toHaveLength(2);
  await act(async()=>pending.resolve(reply({...catalogue,token:next,parts:[{...catalogue.parts[0]!,collapsed:true}]})));
  expect(document.getElementById(busyId)).toBeNull();
  expect(ungroup()).toHaveFocus();
  expect(ungroup()).not.toHaveAttribute("aria-describedby");
  act(()=>create().focus());const tip=screen.getByRole("tooltip");
  fireEvent.click(document.querySelector('[data-part="book-toggle"]')!);
  expect(tip).not.toBeInTheDocument();
  expect(screen.queryByRole("tooltip")).toBeNull();
});
