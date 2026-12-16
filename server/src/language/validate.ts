import {
  DRAFT_PARTS, type DraftNormalization, type DraftPack, type DraftParts,
  type DraftSegmentation, type PackErrorCode,
} from './types.js';

export class PackError extends Error {
  constructor(readonly code: PackErrorCode) {
    super(code);
    this.name = 'PackError';
  }
}

function fail(code: PackErrorCode): never { throw new PackError(code); }

function dataRecord(value: unknown, code: PackErrorCode): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(code);
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail(code);
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor?.enumerable
      || !Object.hasOwn(descriptor, 'value') || descriptor.value === undefined) fail(code);
    copy[key] = descriptor.value;
  }
  return copy;
}

function exactKeys(row: Record<string, unknown>, keys: readonly string[], code: PackErrorCode): void {
  if (Object.keys(row).length !== keys.length || !keys.every(key => Object.hasOwn(row, key))) fail(code);
}

export function draftVersion(v: unknown): string {
  const component = /^(?:0|[1-9][0-9]{0,5})$/u;
  if (typeof v !== 'string') return fail('invalid_pack');
  const parts = v.split('.');
  if (parts.length !== 3 || !parts.every(p => component.test(p) && !/\s/u.test(p))) fail('invalid_pack');
  return v;
}

export function draftLanguage(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 63 || /[^A-Za-z0-9-]/u.test(v)
    || v.toLowerCase().split('-').some(chunk => chunk.length === 1)
    || /^und(?:-|$)/iu.test(v)) fail('invalid_language');
  try {
    if (Intl.getCanonicalLocales(v)[0] === v) return v;
  } catch {
    // Native locale parser details are not exposed.
  }
  return fail('invalid_language');
}

function list(value: unknown, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length < min
    || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) fail('invalid_part');
  const copy: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d?.enumerable || !Object.hasOwn(d, 'value') || d.value === undefined) fail('invalid_part');
    copy.push(d.value);
  }
  return copy;
}

const prohibited = /[\p{Cc}\p{Cf}\p{Cs}]/u;

function scalar(s: unknown): string {
  if (typeof s !== 'string' || [...s].length !== 1 || prohibited.test(s) || /\s|\p{White_Space}/u.test(s)) fail('invalid_part');
  return s;
}

function abbreviation(s: unknown): string {
  if (typeof s !== 'string' || s.length === 0 || [...s].length > 32 || prohibited.test(s)
    || s !== s.normalize('NFC') || /^(?:\s|\p{White_Space})|(?:\s|\p{White_Space})$/u.test(s)) fail('invalid_part');
  return s;
}

function unique<T>(entries: T[], identity: (entry: T) => string): readonly T[] {
  if (new Set(entries.map(identity)).size !== entries.length) fail('invalid_part');
  return Object.freeze(entries);
}

function segmentation(input: unknown): DraftSegmentation {
  const p = dataRecord(input, 'invalid_part');
  exactKeys(p, ['counting_unit', 'sentence_end_marks', 'abbreviations', 'quote_pairs'], 'invalid_part');
  if (p.counting_unit !== 'words' && p.counting_unit !== 'characters') fail('invalid_part');
  const marks = unique(list(p.sentence_end_marks, 1, 32).map(scalar), x => x);
  const abbrs = unique(list(p.abbreviations, 0, 256).map(abbreviation), x => x);
  const pairs = unique(list(p.quote_pairs, 1, 16).map(inputPair => {
    const pair = list(inputPair, 2, 2);
    return Object.freeze([scalar(pair[0]), scalar(pair[1])] as const);
  }), x => x[0]);
  return Object.freeze({counting_unit: p.counting_unit, sentence_end_marks: marks,
    abbreviations: abbrs, quote_pairs: pairs});
}

function normalization(input: unknown): DraftNormalization {
  const p = dataRecord(input, 'invalid_part');
  exactKeys(p, ['unicode_form', 'fold_uses'], 'invalid_part');
  if (p.unicode_form !== 'NFC' || p.fold_uses !== 'matching_only') fail('invalid_part');
  return Object.freeze({unicode_form: 'NFC', fold_uses: 'matching_only'});
}

export function parsePack(input: unknown): DraftPack {
  const p = dataRecord(input, 'invalid_pack');
  exactKeys(p, ['schema_version', 'language', 'version', 'parts'], 'invalid_pack');
  if (p.schema_version !== 1) fail('invalid_pack');
  const version = draftVersion(p.version);
  const language = draftLanguage(p.language);
  const parts = dataRecord(p.parts, 'invalid_pack');
  const keys = Object.keys(parts).sort();
  if (keys.length === 0) fail('invalid_pack');
  for (const key of keys) {
    if (!DRAFT_PARTS.some(part => part === key)) fail('unsupported_part');
  }
  const valid: DraftParts = {
    ...(Object.hasOwn(parts, 'segmentation') ? {segmentation: segmentation(parts.segmentation)} : {}),
    ...(Object.hasOwn(parts, 'normalization') ? {normalization: normalization(parts.normalization)} : {}),
  };
  return Object.freeze({schema_version: 1, language, version, parts: Object.freeze(valid)});
}
