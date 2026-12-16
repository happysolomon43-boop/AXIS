import {describe, expect, expectTypeOf, it, vi} from 'vitest';
import {inspectDraftCapability} from '../src/language/draft-capability.js';
import {createDraftRegistry} from '../src/language/draft-registry.js';
import {englishDraft} from '../src/language/english-draft.js';
import {CAPABILITY_KINDS, DRAFT_PARTS, PART_CLASS, type DraftPack, type PackErrorCode} from '../src/language/types.js';
import {PackError, parsePack} from '../src/language/validate.js';

function refusal(call: () => unknown, code: PackErrorCode) {
  try {
    call();
  } catch (e) {
    expect(e).toBeInstanceOf(PackError);
    expect(e).toMatchObject({name: 'PackError', message: code, code});
    return;
  }
  throw new Error('Expected refusal');
}

function fixture() {
  return {
    schema_version: 1, language: 'en', version: '0.1.0',
    parts: {
      segmentation: {counting_unit: 'words', sentence_end_marks: ['.', '!', '?'],
        abbreviations: ['Mr.', 'Mrs.', 'Dr.', 'Ms.'],
        quote_pairs: [['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]]},
      normalization: {unicode_form: 'NFC', fold_uses: 'matching_only'},
    },
  };
}

describe('D32 Language Pack draft', () => {
  it('defines eleven taxonomy entries without declaring activation fields', () => {
    expect(PART_CLASS).toEqual({
      segmentation: 'reading', normalization: 'reading',
      extraction_profile: 'reading', prompt_variants: 'reading',
      identity_normalization: 'identity', conventions: 'presentation',
      aids: 'presentation', display: 'presentation', query_cues: 'presentation',
      speech: 'presentation', evaluation: 'release_gate',
    });
    expect(DRAFT_PARTS).toEqual(['segmentation', 'normalization']);
    expectTypeOf<keyof DraftPack>().toEqualTypeOf<'schema_version'|'language'|'version'|'parts'>();
  });

  it('loads exactly the ordered English fixture without unsupported parts', () => {
    expect(englishDraft).toEqual(fixture());
    expect(Object.keys(englishDraft.parts)).toEqual(['segmentation', 'normalization']);
  });

  it('refuses envelope and version errors before language errors', () => {
    for (const input of [null, [], {...fixture(), extra: 1},
      {...fixture(), language: 'EN', version: '0.01.0'},
      {...fixture(), version: '1.0.0\n'}, {...fixture(), version: '1000000.0.0'},
      {...fixture(), parts: {}}]) refusal(() => parsePack(input), 'invalid_pack');
    for (const language of ['EN', 'sr-latn', 'en-US-u-nu-latn', 'en-x-draft', 'und', 'und-Latn', 'en\n']) {
      refusal(() => parsePack({...fixture(), language}), 'invalid_language');
    }
    expect(parsePack({...fixture(), language: 'sr-Latn'}).language).toBe('sr-Latn');
  });

  it('refuses non-data fields and never calls accessors', () => {
    const read = vi.fn(() => 'en');
    const forged = {...fixture()};
    Object.defineProperty(forged, 'language', {enumerable: true, get: read});
    refusal(() => parsePack(forged), 'invalid_pack');
    expect(read).not.toHaveBeenCalled();
    refusal(() => parsePack({...fixture(), [Symbol('extra')]: 1}), 'invalid_pack');
    refusal(() => parsePack(Object.assign(Object.create({hidden: true}), fixture())), 'invalid_pack');
    const marks = new Array(2);
    marks[1] = '!';
    const f = fixture();
    f.parts.segmentation.sentence_end_marks = marks;
    refusal(() => parsePack(f), 'invalid_part');
  });

  it('checks strict normalization and quote/abbreviation boundaries', () => {
    const f = fixture();
    f.parts.normalization.unicode_form = 'NFD';
    refusal(() => parsePack(f), 'invalid_part');
    const g = fixture();
    g.parts.segmentation.quote_pairs.push(['“', ']']);
    refusal(() => parsePack(g), 'invalid_part');
    for (const bad of ['\ud800', '\u0000', ' ', '\u0085', '\u200d', '!!']) {
      const h = fixture();
      h.parts.segmentation.sentence_end_marks.push(bad);
      refusal(() => parsePack(h), 'invalid_part');
    }
    for (const bad of ['e\u0301.', ' Dr.', 'Dr. ', 'Mr.']) {
      const h = fixture();
      h.parts.segmentation.abbreviations.push(bad);
      refusal(() => parsePack(h), 'invalid_part');
    }
    const h = fixture();
    h.parts.segmentation.sentence_end_marks.push('.');
    refusal(() => parsePack(h), 'invalid_part');
    expect(parsePack(fixture()).parts.segmentation?.quote_pairs[2]).toEqual(['"', '"']);
  });

  it('refuses unknown and not-yet-admitted part payloads', () => {
    const valid = fixture();
    for (const key of ['evaluation', 'prompt_variants', 'unknown']) {
      refusal(() => parsePack({...valid, parts: {...valid.parts, [key]: {}}}), 'unsupported_part');
    }
  });

  it('copies input and freezes every level including quote pairs', () => {
    const input = fixture();
    const result = parsePack(input);
    input.parts.segmentation.quote_pairs[0]![0] = '!';
    expect(result.parts.segmentation?.quote_pairs[0]?.[0]).toBe('“');
    expect(Object.isFrozen(input.parts)).toBe(false);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.parts)).toBe(true);
    expect(Object.isFrozen(result.parts.normalization)).toBe(true);
    expect(Object.isFrozen(result.parts.segmentation?.sentence_end_marks)).toBe(true);
    expect(() => Object.assign(result.parts.segmentation!.quote_pairs[0]!, {0: ']'})).toThrow(TypeError);
    expect(input.parts.segmentation.quote_pairs[0]?.[0]).toBe('!');
  });

  it('serves exact language and version without alias or latest fallback', () => {
    const reg = createDraftRegistry([fixture(), {...fixture(), version: '0.2.0'}]);
    expect(reg.get('en', '0.1.0')).toEqual(fixture());
    expect(reg.get('en', '0.2.0')?.version).toBe('0.2.0');
    expect(reg.get('en-Latn', '0.1.0')).toBeUndefined();
    expect(reg.get('en-US', '0.1.0')).toBeUndefined();
    expect(reg.get('en', '0.3.0')).toBeUndefined();
    expect(createDraftRegistry([]).get('en', '0.1.0')).toBeUndefined();
    refusal(() => reg.get('EN', '0.1.0'), 'invalid_language');
    refusal(() => reg.get('en', 'latest'), 'invalid_pack');
    refusal(() => createDraftRegistry([fixture(), fixture()]), 'duplicate_pack');
  });

  it('never offers any draft capability, including speech and counts', () => {
    expect(CAPABILITY_KINDS).toHaveLength(12);
    for (const kind of CAPABILITY_KINDS) {
      expect(inspectDraftCapability(englishDraft, kind)).toEqual({
        status: 'not_supported', reason: 'no_evaluation', offer: false,
      });
    }
    refusal(() => inspectDraftCapability(englishDraft, 'other'), 'invalid_capability');
    refusal(() => inspectDraftCapability({...fixture(), status: 'validated'}, 'reading'), 'invalid_pack');
  });

  it('break-it probe: invalid normalization cannot replace existing admitted data', () => {
    const old = createDraftRegistry([englishDraft]);
    const before = JSON.stringify(old.get('en', '0.1.0'));
    const bad = fixture();
    bad.parts.normalization.unicode_form = 'NFD';
    refusal(() => createDraftRegistry([{...fixture(), version: '0.2.0'}, bad]), 'invalid_part');
    expect(JSON.stringify(old.get('en', '0.1.0'))).toBe(before);
    expect(old.get('en', '0.2.0')).toBeUndefined();
  });
});
