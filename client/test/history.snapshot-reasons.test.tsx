import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,test} from "vitest";
import {History} from "../src/history/History";
import {historyReason} from "../src/history/HistoryReasonButton";
import {copy} from "../src/copy";
import {reply} from "./d06.fixtures";
import {deferred,mockApi} from "./helpers";
import {historyPath,versionPath,versionTextB} from "./historyFixtures";
import {chapterA,eligible,named,namePath,seriesId,snapshot,errorReply,historyNamed} from "./namedCutFixtures";
import {history,removed,path} from "./snapshotLabelFixtures";

test("only original inert actions have closed phase reasons; true admission is not inferred",()=>{
  const both={label:"checking",restore:true,naming:"pending"} as const;
  expect(historyReason("open",false,both)).toBeNull();
  expect(historyReason("open",true,both)).toBe("history.reason.labelChecking");
  expect(historyReason("label",true,both)).toBe("history.reason.labelChecking");
  expect(historyReason("check",true,both)).toBe("history.reason.labelChecking");
  expect(historyReason("form",true,both)).toBe("history.reason.naming");
  const editing={label:"idle",restore:false,naming:"editing"} as const;
  expect(historyReason("open",true,editing)).toBeNull();
  expect(historyReason("label",true,editing)).toBe("history.reason.openNaming");
  expect(historyReason("open",true,{...editing,restore:true})).toBe("history.reason.restore");
});

test("a held name write describes existing form actions, keeps Cancel focus and never enables inert Remove",async()=>{
  const held=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:historyPath,reply:reply(history())},{method:"GET",path:versionPath(named.id),reply:reply(versionTextB)},
    {method:"POST",path:namePath,reply:()=>held.promise}]);
  const ui=render(<History chapterId={chapterA.id} seriesId={seriesId}/>);
  const p=(name:string)=>ui.container.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
  await waitFor(()=>expect(p("snapshot-filter")).toBeInTheDocument());
  fireEvent.click(ui.container.querySelector(`[data-version-id="${named.id}"] [data-part="version-open"]`)!);
  await waitFor(()=>expect(p("snapshot-remove")).toBeInTheDocument());
  const remove=p("snapshot-remove"),open=p("snapshot-name-action");
  fireEvent.click(open);
  expect(remove).toHaveAccessibleDescription(copy["history.reason.openNaming"]);
  expect(open).not.toHaveAttribute("aria-describedby");
  const input=p("snapshot-name-input");fireEvent.change(input,{target:{value:"Mark this"}});
  fireEvent.submit(p("snapshot-name-form"));
  const cancel=p("snapshot-name-cancel"),submit=p("snapshot-name-submit");
  for(const el of [cancel,submit,remove,open])expect(el).toHaveAccessibleDescription(copy["history.reason.naming"]);
  act(()=>cancel.focus());
  expect(screen.getByRole("tooltip")).toHaveTextContent(copy["history.reason.naming"]);
  const id=cancel.getAttribute("aria-describedby")!;
  fireEvent.click(cancel);fireEvent.click(remove);fireEvent.submit(p("snapshot-name-form"));
  expect(cancel).toHaveFocus();expect(api.calls.filter(c=>c.method==="POST")).toHaveLength(1);
  await act(async()=>held.resolve(reply({snapshot:snapshot(eligible,"Mark this")})));
  await waitFor(()=>expect(p("snapshot-name-form")).toBeNull());
  expect(document.getElementById(id)).toBeNull();
  expect(remove).not.toHaveAttribute("aria-describedby");
  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("actual checking phase updates an unchanged Remove reason and manual check never repeats the write",async()=>{
  const first=deferred<ReturnType<typeof reply>>(),manual=deferred<ReturnType<typeof reply>>();
  const api=mockApi([{method:"GET",path:historyPath,reply:(_,n)=>n===0?reply(history()):n===1?first.promise:manual.promise},
    {method:"GET",path:versionPath(named.id),reply:reply(versionTextB)},{method:"POST",path,reply:errorReply(500,"internal")}]);
  const ui=render(<History chapterId={chapterA.id} seriesId={seriesId}/>);
  const p=(name:string)=>ui.container.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
  await waitFor(()=>expect(p("snapshot-filter")).toBeInTheDocument());
  fireEvent.click(ui.container.querySelector(`[data-version-id="${named.id}"] [data-part="version-open"]`)!);
  await waitFor(()=>expect(p("snapshot-remove")).toBeInTheDocument());
  fireEvent.click(p("snapshot-remove"));
  await waitFor(()=>expect(p("snapshot-remove")).toHaveAccessibleDescription(copy["history.reason.labelChecking"]));
  const id=p("snapshot-remove").getAttribute("aria-describedby");
  await act(async()=>first.resolve(reply(historyNamed)));
  expect(p("snapshot-remove")).toHaveAttribute("aria-describedby",id);
  expect(p("snapshot-remove")).toHaveAccessibleDescription(copy["history.reason.labelUnconfirmed"]);
  const check=p("snapshot-lifecycle-check");
  expect(check).not.toHaveAttribute("aria-describedby");
  act(()=>check.focus());fireEvent.click(check);
  expect(check).toHaveAccessibleDescription(copy["history.reason.labelChecking"]);
  const retired=check.getAttribute("aria-describedby")!;
  fireEvent.click(check);fireEvent.click(p("snapshot-remove"));
  expect(api.calls.filter(c=>c.path===historyPath)).toHaveLength(3);
  expect(api.calls.filter(c=>c.method==="POST")).toHaveLength(1);
  await act(async()=>manual.resolve(reply(history(removed))));
  expect(p("snapshot-remove-undo")).toHaveFocus();
  expect(document.getElementById(retired)).toBeNull();
});
