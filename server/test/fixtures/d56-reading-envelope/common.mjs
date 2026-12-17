const keys = ["kind", "polarity", "explicitness", "aspect", "raw_confidence", "evidence"];
const kinds = ["FACT", "EVENT", "RULE", "TIME", "EXPECT", "PAYOFF", "EXCLUDE", "CALLBACK", "FREE"];
const polarities = ["affirms", "denies"];
const explicitnesses = ["stated", "implied", "inferred"];
const aspects = ["state_at", "state_since", "state_during", "event_at", "timeless", "backward", "future", "hypothetical"];

export function checkShapeAndLiterals(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.getPrototypeOf(input) !== Object.prototype) {
    return {ok: false, code: "SHAPE"};
  }

  const actualKeys = Reflect.ownKeys(input);
  if (actualKeys.length !== keys.length || actualKeys.some(key => !keys.includes(key))) {
    return {ok: false, code: "SHAPE"};
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      return {ok: false, code: "SHAPE"};
    }
  }

  if (!kinds.includes(input.kind)) return {ok: false, code: "KIND"};
  if (!polarities.includes(input.polarity)) return {ok: false, code: "POLARITY"};
  if (!explicitnesses.includes(input.explicitness)) return {ok: false, code: "EXPLICITNESS"};
  if (!aspects.includes(input.aspect)) return {ok: false, code: "ASPECT"};
  return {ok: true};
}

export function checkCommonEnvelope(input) {
  const shape = checkShapeAndLiterals(input);
  if (!shape.ok) return shape;

  const confidence = input.raw_confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) ||
      confidence < 0 || confidence > 1) {
    return {ok: false, code: "CONFIDENCE"};
  }

  const evidence = input.evidence;
  if (!Array.isArray(evidence) || evidence.length === 0) {
    return {ok: false, code: "EVIDENCE"};
  }
  for (let index = 0; index < evidence.length; index += 1) {
    if (!Object.hasOwn(evidence, index)) return {ok: false, code: "EVIDENCE"};
  }
  return {ok: true};
}
