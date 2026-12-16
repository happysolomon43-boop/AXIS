import { createHash } from "node:crypto";
import { checkOutput, limits, requireTransfer, TransferFault, type TransferFormat, type TransferReadResult } from "./transfer-contract.js";
import { readWord } from "./transfer-docx.js";
import { readEpub } from "./transfer-epub.js";
import { TransferPackage } from "./transfer-package.js";
import { TransferXmlReader } from "./transfer-xml.js";
export type { TransferFormat, TransferItem, TransferReadError, TransferReadResult } from "./transfer-contract.js";

/** Intended only for authenticated in-process consumers in a later delivery. */
export async function readTransferSource(input: {format: TransferFormat; bytes: Uint8Array}): Promise<TransferReadResult> {
  let archive: TransferPackage | undefined;
  try {
    requireTransfer(input && (input.format === "docx" || input.format === "epub"), "INVALID_INPUT");
    requireTransfer(input.bytes instanceof Uint8Array && input.bytes.length > 0, "INVALID_INPUT");
    requireTransfer(input.bytes.length <= limits.archive, "LIMIT_EXCEEDED");
    const format = input.format;
    const bytes = Buffer.from(input.bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    archive = await TransferPackage.open(bytes);
    const xml = new TransferXmlReader(archive);
    const readback = format === "docx" ? await readWord(archive, xml) : await readEpub(archive, xml);
    checkOutput(readback);
    return { ok: true, source: { format, sha256 }, ...readback, unsupported: [] };
  } catch (err) {
    return { ok: false, code: err instanceof TransferFault ? err.code : "INVALID_PACKAGE" };
  } finally {
    archive?.close();
  }
}
