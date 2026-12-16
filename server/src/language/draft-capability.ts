import {CAPABILITY_KINDS} from './types.js';
import {PackError, parsePack} from './validate.js';

const unsupported = Object.freeze({
  status: 'not_supported', reason: 'no_evaluation', offer: false,
} as const);

export function inspectDraftCapability(pack: unknown, capability: unknown): typeof unsupported {
  parsePack(pack);
  if (!CAPABILITY_KINDS.some(kind => kind === capability)) throw new PackError('invalid_capability');
  return unsupported;
}
