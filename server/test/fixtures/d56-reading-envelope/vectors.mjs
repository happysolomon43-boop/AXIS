export function baseCase() {
  return {
    kind: "FACT",
    polarity: "affirms",
    explicitness: "stated",
    aspect: "state_at",
    raw_confidence: 0.93,
    evidence: ["E1"],
  };
}

export function vectors() {
  const rows = [];
  function group(name, positives, negatives, code) {
    positives.forEach((input, index) => {
      rows.push({name: `${name} positive ${index + 1}`, input, expected: {ok: true}});
    });
    negatives.forEach((input, index) => {
      rows.push({name: `${name} negative ${index + 1}`, input, expected: {ok: false, code}});
    });
  }

  const {aspect: omittedAspect, ...withoutAspect} = baseCase();
  const {kind, ...withoutKind} = baseCase();
  const inheritedKind = Object.assign(Object.create({kind}), withoutKind);
  const accessorKind = Object.defineProperty(baseCase(), "kind", {
    get() { throw new Error("fixture shape getter accessed"); },
  });
  const symbolKey = {...baseCase(), [Symbol("extra")]: null};
  const nonenumerableKind = Object.defineProperty(baseCase(), "kind", {enumerable: false});
  group("shape", [baseCase()], [
    null, [baseCase()], withoutAspect, {...baseCase(), predicate: null},
    inheritedKind, accessorKind, symbolKey, nonenumerableKind,
  ], "SHAPE");

  const values = (field, cases) => cases.map(value => ({...baseCase(), [field]: value}));
  for (const [field, positives, negatives, code] of [
    ["kind", ["FACT", "EVENT", "RULE", "TIME", "EXPECT", "PAYOFF", "EXCLUDE", "CALLBACK", "FREE"], ["fact", "CAUSE", null], "KIND"],
    ["polarity", ["affirms", "denies"], ["affirm", " Affirms", false], "POLARITY"],
    ["explicitness", ["stated", "implied", "inferred"], ["stated ", "Inferred", 0], "EXPLICITNESS"],
    ["aspect", ["state_at", "state_since", "state_during", "event_at", "timeless", "backward", "future", "hypothetical"], ["event-at", "present", []], "ASPECT"],
    ["raw_confidence", [0, 1, 0.5], [-0.000001, 1.000001, "0.93", null, NaN, Infinity, -Infinity], "CONFIDENCE"],
    ["evidence", [["E1", "E2"]], [[], null, "E1", Array(1), {0: "E1", length: 1}], "EVIDENCE"],
  ]) {
    group(field, values(field, positives), values(field, negatives), code);
  }

  rows.push(
    {name: "ordering positive 1", input: Object.fromEntries(Object.entries(baseCase()).reverse()), expected: {ok: true}},
    {name: "ordering negative 1", input: {...baseCase(), kind: "fact", raw_confidence: 2}, expected: {ok: false, code: "KIND"}},
    {name: "ordering negative 2", input: {...baseCase(), predicate: null, kind: "fact"}, expected: {ok: false, code: "SHAPE"}},
  );
  return rows;
}

export function opaqueEvidenceCase() {
  const input = baseCase();
  const evidence = [];
  let reads = 0;
  // This synthetic slot tests opacity, not that any entry is a valid anchor.
  Object.defineProperty(evidence, "0", {
    enumerable: true,
    get() {
      reads += 1;
      throw new Error("opaque fixture slot accessed");
    },
  });
  input.evidence = evidence;
  return {input, readCount: () => reads};
}
