/** Internal byte-to-readback boundary. No route or persistence consumer. */
export type TransferFormat = "docx" | "epub";
export type TransferReadError = "INVALID_INPUT" | "LIMIT_EXCEEDED" | "FORMAT_MISMATCH" | "INVALID_PACKAGE" | "UNSUPPORTED_SOURCE";
export type TransferItem = {
  id: string;
  partPath: string;
  position: number;
  role: "paragraph" | "heading" | "chapter" | "frontmatter" | "backmatter";
  text: string;
  acceptedText: string | null;
};
export type TransferReadResult =
  | { ok: true; source: { format: TransferFormat; sha256: string }; documentTitle: string | null; items: TransferItem[]; unsupported: [] }
  | { ok: false; code: TransferReadError };
export const limits = Object.freeze({
  archive: 8_388_608, member: 8_388_608, inventoryBytes: 33_554_432,
  entries: 512, items: 256, xmlEvents: 65_536, xmlDepth: 48, output: 1_048_576
});
export class TransferFault extends Error {
  constructor(readonly code: TransferReadError) { super(code); }
}
export function requireTransfer(value: unknown, code: TransferReadError = "INVALID_PACKAGE"): asserts value {
  if (!value) throw new TransferFault(code);
}
export type Readback = { documentTitle: string | null; items: TransferItem[] };
export function checkOutput(r: Readback): void {
  requireTransfer(r.items.length <= limits.items, "LIMIT_EXCEEDED");
  let n = 0;
  const strings = [r.documentTitle, ...r.items.flatMap(x => [x.id, x.partPath, x.role, x.text, x.acceptedText])];
  for (const value of strings) {
    if (value === null) continue;
    for (const _point of value) {
      if (++n > limits.output) throw new TransferFault("LIMIT_EXCEEDED");
    }
  }
}
