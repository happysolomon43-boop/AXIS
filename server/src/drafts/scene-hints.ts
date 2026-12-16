import type { SceneRow, VersionDetail } from "../corpus/repo.js";

type SceneHint = Pick<SceneRow, "ordinal" | "first_block" | "last_block" | "time_mode"> & {
  pov: string | null;
  location: string | null;
  time: string | null;
};

export type DraftSceneHints =
  | { state: "no_version"; base_version: null; base_revision: 0; hints_hash: null; scenes: [] }
  | { state: "unproved"; base_version: string; base_revision: number; hints_hash: null; scenes: [] }
  | { state: "exact"; base_version: string; base_revision: number; hints_hash: string; scenes: SceneHint[] };

type HintBase = Pick<VersionDetail, "id" | "content" | "hints_hash">;
type DraftCoordinate = { base_version: string; revision: number; content: string };

// Input rows are the ordered immutable scenes of this version, read with the
// current Draft in one owner-checked snapshot. This does not map changed text.
export function projectDraftSceneHints(
  version: HintBase | null, draft: DraftCoordinate | null, scenes: readonly SceneRow[],
): DraftSceneHints {
  if (draft !== null && (version === null || draft.base_version !== version.id)) {
    throw new Error("Invalid draft scene hint base");
  }
  if (version === null) return { state: "no_version", base_version: null, base_revision: 0, hints_hash: null, scenes: [] };
  const coordinate = { base_version: version.id, base_revision: draft?.revision ?? 0 };
  if (draft !== null && draft.content !== version.content) {
    return { state: "unproved", ...coordinate, hints_hash: null, scenes: [] };
  }
  return {
    state: "exact", ...coordinate, hints_hash: version.hints_hash,
    scenes: scenes.map(({ ordinal, first_block, last_block, pov_hint, location_hint, time_hint, time_mode }) => ({
      ordinal, first_block, last_block, pov: pov_hint, location: location_hint, time: time_hint, time_mode,
    })),
  };
}
