export const PART_CLASS = Object.freeze({
  segmentation: 'reading',
  normalization: 'reading',
  extraction_profile: 'reading',
  prompt_variants: 'reading',
  identity_normalization: 'identity',
  conventions: 'presentation',
  aids: 'presentation',
  display: 'presentation',
  query_cues: 'presentation',
  speech: 'presentation',
  evaluation: 'release_gate',
} as const);

export type PartKind = keyof typeof PART_CLASS;
export const DRAFT_PARTS = Object.freeze(['segmentation', 'normalization'] as const);

export const CAPABILITY_KINDS = Object.freeze([
  'reading', 'identity_matching', 'questions_and_renderings', 'glosses',
  'watch', 'partner_reading', 'partner_judgments', 'realization',
  'writing_aids', 'speech', 'counts', 'interface',
] as const);
export type CapabilityKind = typeof CAPABILITY_KINDS[number];

export type PackErrorCode = 'invalid_pack' | 'invalid_language'
  | 'unsupported_part' | 'invalid_part' | 'duplicate_pack' | 'invalid_capability';

export type DraftSegmentation = Readonly<{
  counting_unit: 'words' | 'characters';
  sentence_end_marks: readonly string[];
  abbreviations: readonly string[];
  quote_pairs: readonly (readonly [string, string])[];
}>;

export type DraftNormalization = Readonly<{
  unicode_form: 'NFC';
  fold_uses: 'matching_only';
}>;

export type DraftParts = Readonly<{
  segmentation?: DraftSegmentation;
  normalization?: DraftNormalization;
}>;

export type DraftPack = Readonly<{
  schema_version: 1;
  language: string;
  version: string;
  parts: DraftParts;
}>;
