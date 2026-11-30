import { expect, test } from "vitest";
import { chooseComparePair, chooseCompareHeadPair, compareChoiceIds, DRAFT_HEAD_CHOICE_ID } from "../src/history/comparePair";
import { v1, v2, v3 } from "./d20Fixtures";

test("AXB-0205 AC1 exact choice order and fresh arrays without mutating saved catalogue", () => {
  const ids = Object.freeze([v3, v2, v1]);
  const enabled = compareChoiceIds(ids, true), disabled = compareChoiceIds(ids, false);
  expect([enabled, disabled, chooseCompareHeadPair(ids, v1), ids]).toEqual([
    [v3, v2, v1, "draft-head"], [v3, v2, v1], { a: v1, b: "draft-head" }, [v3, v2, v1],
  ]);
  expect(DRAFT_HEAD_CHOICE_ID).toBe("draft-head");
  expect(disabled).not.toBe(ids);
  expect(compareChoiceIds(ids, true)).not.toBe(enabled);
  enabled.pop(); disabled.pop();
  expect(ids).toEqual([v3, v2, v1]);
});

test("AXB-0205 AC2 singleton, absent and empty selection", () => {
  const ids = Object.freeze([v1]), empty = Object.freeze([] as string[]);
  expect([chooseComparePair(ids, v1), chooseCompareHeadPair(ids, v1), chooseCompareHeadPair(ids, v2), compareChoiceIds(empty, true)]).toEqual([
    { a: v1, b: null }, { a: v1, b: "draft-head" }, null, [],
  ]);
  expect(chooseCompareHeadPair(empty, v1)).toBeNull();
  expect(compareChoiceIds(empty, false)).not.toBe(empty);
});
