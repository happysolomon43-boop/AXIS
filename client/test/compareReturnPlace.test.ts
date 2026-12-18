import { expect, test } from "vitest";
import { compareReturnPlace } from "../src/history/compareReturnPlace";

test("AXB-0486 projects the admitted title and one-based paragraph", () => {
  expect(compareReturnPlace("  River Gate  ", 14)).toEqual({ kind: "named", title: "River Gate", paragraph: 14 });
});

test.each([[null, 2], ["", 2], ["  ", 2], ["Ashfall", 0], ["Ashfall", 2.5], ["Ashfall", NaN], ["Ashfall", "2"], ["Ashfall", Number.MAX_SAFE_INTEGER + 1]])(
  "AXB-0486 refuses an incomplete place (%s, %s)", (title, paragraph) => {
    expect(compareReturnPlace(title, paragraph)).toEqual({ kind: "unknown" });
  }
);
