import {act,fireEvent,waitFor} from "@testing-library/react";
import {expect,test} from "vitest";
import {readFileSync} from "node:fs";
import {mountShell,select,observed} from "./toolbarPullBackFixtures";
import {list,landed,part,success} from "./d18Fixtures";
import {deferred,internalError} from "./helpers";
import {reply} from "./d06.fixtures";

test("AXB-0195 AC1 origin status and retry are adjacent and visible on collapse without taking unrelated focus",async()=>{
  const ui=await mountShell("network",{list:(_,n)=>n===0?select(list):n===1?internalError:select(landed)});
  act(()=>ui.view.focus());await act(async()=>fireEvent.click(ui.button));const toggle=part(ui.container,"book-toggle");
  fireEvent.click(toggle);expect(ui.view.dom).toHaveFocus();
  const status=part(ui.container,"pull-back-failure"),retry=part(ui.container,"pull-back-check");
  expect(status).toHaveAttribute("role","status");expect(status).toHaveClass("ax-binder__pullback-failure","ax-binder__pullback-failure--unsettled");
  expect(status.nextElementSibling).toBe(retry);expect(retry).toHaveClass("ax-button","ax-button--quiet","ax-binder__pullback-check");
  expect(retry).toBeVisible();expect(status).toBeVisible();expect(retry.parentElement?.lastElementChild).toBe(retry);
  await act(async()=>fireEvent.click(retry));expect(ui.view.dom).toHaveFocus();expect(status).not.toBeInTheDocument();
});
test("AXB-0195 AC2/3 stable native slot, tooltip and focused action fallback retain editor",async()=>{
  const post=deferred<ReturnType<typeof reply>>(),ui=await mountShell(()=>post.promise),button=ui.button;
  const doc=ui.view.state.doc,selection=ui.view.state.selection;
  expect(button).toHaveClass("ax-button","ax-button--quiet","ax-draft__pullback");
  expect(button.previousElementSibling).toBe(ui.part("autosave"));expect(button.nextElementSibling).toBe(ui.part("snapshot"));
  expect(button.querySelectorAll('[aria-hidden="true"].ax-draft__pullback-size')).toHaveLength(2);
  expect(button).toHaveAccessibleName("Pull back to Draft");expect(button).not.toHaveAttribute("aria-describedby");
  act(()=>button.focus());fireEvent.click(button);
  expect(button).toHaveAccessibleName("Pulling back...");expect(button).toHaveAccessibleDescription("Pulling back...");
  const tooltipId=button.getAttribute("aria-describedby")!;
  const ownTooltip=document.getElementById(tooltipId);
  expect(ownTooltip).toHaveAttribute("role","tooltip");expect(ownTooltip).toBeVisible();
  expect(button).toHaveFocus();expect(ui.view.editable).toBe(false);
  fireEvent.keyDown(button,{key:"Escape"});expect(button).toHaveFocus();
  await act(async()=>post.resolve(reply(success)));
  await waitFor(()=>expect(button).not.toBeInTheDocument());expect(ui.view.dom).toHaveFocus();
  expect(ui.view.state.doc).toBe(doc);expect(ui.view.state.selection.eq(selection)).toBe(true);expect(observed.ready).toBe(1);
  expect(ownTooltip).not.toBeInTheDocument();
  expect(document.getElementById(tooltipId)).toBeNull();
  expect(document.querySelector('[role="tooltip"]:not([hidden])')).toBeNull();
});
test("DCON-023 stylesheet uses only existing tokens, action-scoped sizing, focus and responsive rules",()=>{
  const css=readFileSync("src/styles/draft-pullback.css","utf8"),tokens=readFileSync("src/styles/tokens.css","utf8");
  for(const [,token] of css.matchAll(/var\((--[^)]+)\)/g))expect(tokens).toContain(token+":");
  for(const value of ["display: inline-grid","grid-area: 1/1","visibility: hidden","pointer-events: none","white-space: normal","overflow-wrap: anywhere","block-size: auto","min-inline-size: var(--ax-size-hit-min)","min-block-size: var(--ax-size-row)","outline-offset: 2px","@media (pointer: coarse)","@media (max-width: 767px)","@media (forced-colors: active)","@media (prefers-reduced-motion: reduce)"])expect(css).toContain(value);
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|@keyframes|animation:|position:\s*absolute|!important/);
});
