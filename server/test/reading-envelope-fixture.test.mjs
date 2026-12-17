import assert from "node:assert/strict";
import test from "node:test";
import {checkCommonEnvelope, checkShapeAndLiterals} from "./fixtures/d56-reading-envelope/common.mjs";
import {baseCase, opaqueEvidenceCase, vectors} from "./fixtures/d56-reading-envelope/vectors.mjs";

for (const {name, input, expected} of vectors()) {
  test(name, () => assert.deepEqual(checkCommonEnvelope(input), expected));
}

test("shape refuses accessor, symbol, and nonenumerable own fields", () => {
  const rows = vectors().filter(({name}) => /^shape negative [678]$/.test(name));
  assert.deepEqual(rows.map(({input}) => checkShapeAndLiterals(input)), [
    {ok: false, code: "SHAPE"},
    {ok: false, code: "SHAPE"},
    {ok: false, code: "SHAPE"},
  ]);
});

test("shape-and-literals returns exact kind results independently", () => {
  const rows = vectors().filter(({name}) => name.startsWith("kind "));
  assert.deepEqual(
    rows.map(({input}) => checkShapeAndLiterals(input)),
    rows.map(({expected}) => expected),
  );
});

test("literal refusal uses polarity before aspect", () => {
  assert.deepEqual(checkShapeAndLiterals({...baseCase(), polarity: "affirm", aspect: "present"}), {
    ok: false, code: "POLARITY",
  });
});

test("confidence refusal uses its code before evidence", () => {
  assert.deepEqual(checkCommonEnvelope({...baseCase(), raw_confidence: 2, evidence: []}), {
    ok: false, code: "CONFIDENCE",
  });
});

test("base inputs have independent evidence arrays", () => {
  const first = baseCase();
  const second = baseCase();
  first.evidence.push("E2");
  assert.deepEqual(second.evidence, ["E1"]);
});

test("authored kind negatives have exact expected codes", () => {
  const rows = vectors().filter(({name}) => name.startsWith("kind negative "));
  assert.deepEqual(rows.map(({expected}) => expected.code), ["KIND", "KIND", "KIND"]);
});

test("repeated checks do not mutate a frozen input or reuse a result", () => {
  const input = baseCase();
  Object.freeze(input.evidence);
  Object.freeze(input);
  const results = [checkCommonEnvelope(input), checkCommonEnvelope(input)];
  assert.deepEqual(results, [{ok: true}, {ok: true}]);
  assert.notStrictEqual(results[0], results[1]);
});

test("independent refusals do not carry state between checks", () => {
  const a = {...baseCase(), raw_confidence: 2};
  const b = {...baseCase(), kind: "fact"};
  assert.deepEqual([a, b, a].map(checkCommonEnvelope), [
    {ok: false, code: "CONFIDENCE"},
    {ok: false, code: "KIND"},
    {ok: false, code: "CONFIDENCE"},
  ]);
});

test("opaque evidence slot is present but never read", () => {
  const {input, readCount} = opaqueEvidenceCase();
  const result = checkCommonEnvelope(input);
  assert.deepEqual({result, reads: readCount()}, {result: {ok: true}, reads: 0});
});
