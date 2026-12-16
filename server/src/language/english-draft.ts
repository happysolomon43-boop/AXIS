import {parsePack} from './validate.js';

export const englishDraft = parsePack({
  schema_version: 1,
  language: 'en',
  version: '0.1.0',
  parts: {
    segmentation: {
      counting_unit: 'words',
      sentence_end_marks: ['.', '!', '?'],
      abbreviations: ['Mr.', 'Mrs.', 'Dr.', 'Ms.'],
      quote_pairs: [['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]],
    },
    normalization: {unicode_form: 'NFC', fold_uses: 'matching_only'},
  },
});
