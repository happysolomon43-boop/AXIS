import type {DraftPack} from './types.js';
import {draftLanguage, draftVersion, PackError, parsePack} from './validate.js';

export function createDraftRegistry(packs: readonly unknown[]): Readonly<{
  get(language: string, version: string): DraftPack | undefined;
}> {
  const exact = new Map<string, DraftPack>();
  for (const input of packs) {
    const pack = parsePack(input);
    const key = pack.language + ':' + pack.version;
    if (exact.has(key)) throw new PackError('duplicate_pack');
    exact.set(key, pack);
  }
  return Object.freeze({
    get(language: string, version: string): DraftPack | undefined {
      const validVersion = draftVersion(version);
      return exact.get(draftLanguage(language) + ':' + validVersion);
    },
  });
}
