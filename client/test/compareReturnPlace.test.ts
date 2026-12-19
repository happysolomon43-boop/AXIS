import { expect, test } from "vitest";
import { compareReturnPlace, compareReturnCaption, fitCompareReturnTitle } from "../src/history/compareReturnPlace";

test("AXB-0486 projects the admitted title and one-based paragraph", () => {
  expect(compareReturnPlace("  River Gate  ", 14)).toEqual({ kind: "named", title: "River Gate", paragraph: 14 });
});

test.each([[null, 2], ["", 2], ["  ", 2], ["Ashfall", 0], ["Ashfall", 2.5], ["Ashfall", NaN], ["Ashfall", "2"], ["Ashfall", Number.MAX_SAFE_INTEGER + 1]])(
  "AXB-0486 refuses an incomplete place (%s, %s)", (title, paragraph) => {
    expect(compareReturnPlace(title, paragraph)).toEqual({ kind: "unknown" });
  }
);

test("AXB-0502 projects only the captured named or neutral tuple", () => {
  expect(compareReturnCaption({ kind: "named", title: "River Gate", paragraph: 3 })).toEqual({
    full: "Back to River Gate, paragraph 3", compact: { action: "Back", chapter: "River Gate" },
  });
  expect(compareReturnCaption({ kind: "unknown" })).toEqual({ full: "Back to text", compact: null });
});

test("AXB-0510 preserves exact fit and segments combining and joined graphemes", () => {
  const place = { kind: "named", title: "é👩‍🔬ABZ", paragraph: 3 } as const;
  const { full } = compareReturnCaption(place);
  expect(fitCompareReturnTitle(place, full, 10, () => 10)).toBe(full);
  const inputs: string[] = [];
  const result = fitCompareReturnTitle(place, full, 10, value => {
    inputs.push(value);
    return inputs.length === 3 ? 10 : 11;
  });
  expect(inputs).toEqual([full, "Back to é👩‍🔬…BZ, paragraph 3", "Back to é👩‍🔬…Z, paragraph 3"]);
  expect(result).toBe(inputs[2]);
  expect(fitCompareReturnTitle(place, full, 10, () => 11)).toBe(full);
  expect(fitCompareReturnTitle(place, full, 10, () => NaN)).toBe(full);
});
