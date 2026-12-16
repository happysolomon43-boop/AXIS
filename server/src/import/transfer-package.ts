import yauzl, { type Entry, type ZipFile } from "yauzl";
import { limits, requireTransfer, TransferFault } from "./transfer-contract.js";

function safeName(name: string): boolean {
  if (!name || /[\\?#:\u0000-\u001f\u007f]/u.test(name) || /%(?:2f|5c|00)/iu.test(name)) return false;
  if (name !== name.normalize("NFC")) return false;
  let length = 0;
  for (const _point of name) if (++length > 260) return false;
  return name.split("/").every(x => x !== "" && x !== "." && x !== "..");
}
/** Resolve an explicitly relative archive reference, never a filesystem or URL. */
export function memberTarget(basePath: string, relative: string): string {
  requireTransfer(safeName(relative));
  const slash = basePath.lastIndexOf("/");
  const joined = (slash >= 0 ? basePath.slice(0, slash + 1) : "") + relative;
  requireTransfer(safeName(joined));
  return joined;
}

export class TransferPackage {
  private readonly entries = new Map<string, Entry>();
  private readonly readNames = new Set<string>();
  private readonly order: string[] = [];
  private constructor(private readonly zip: ZipFile) {}
  static async open(bytes: Buffer): Promise<TransferPackage> {
    const zip = await new Promise<ZipFile>((resolve, reject) => {
      yauzl.fromBuffer(bytes, { autoClose: false, lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
        (err, result) => err || !result ? reject(new TransferFault("INVALID_PACKAGE")) : resolve(result));
    });
    const pkg = new TransferPackage(zip);
    // Post-admission asynchronous zip errors also remain local to this reader.
    zip.on("error", () => undefined);
    try {
      await pkg.index();
      return pkg;
    } catch (err) {
      pkg.close();
      throw err;
    }
  }
  private async index(): Promise<void> {
    requireTransfer(Number.isSafeInteger(this.zip.entryCount) && this.zip.entryCount >= 0);
    requireTransfer(this.zip.entryCount <= limits.entries, "LIMIT_EXCEEDED");
    return new Promise<void>((resolve, reject) => {
      const names = new Set<string>();
      let total = 0;
      const clean = () => { this.zip.off("entry", add); this.zip.off("end", end); this.zip.off("error", invalid); };
      const end = () => { clean(); resolve(); };
      const fail = (err: unknown) => { clean(); reject(err); };
      const invalid = () => fail(new TransferFault("INVALID_PACKAGE"));
      const add = (entry: Entry) => {
        try {
          const directory = entry.fileName.endsWith("/");
          const name = directory ? entry.fileName.slice(0, -1) : entry.fileName;
          const key = name.toLowerCase();
          requireTransfer(safeName(name) && !names.has(key));
          names.add(key);
          this.order.push(name);
          const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
          requireTransfer(mode === 0 || mode === (directory ? 0o040000 : 0o100000));
          requireTransfer(!(entry.generalPurposeBitFlag & 1), "UNSUPPORTED_SOURCE");
          requireTransfer(entry.compressionMethod === 0 || entry.compressionMethod === 8, "UNSUPPORTED_SOURCE");
          requireTransfer(Number.isSafeInteger(entry.uncompressedSize) && entry.uncompressedSize >= 0);
          requireTransfer(Number.isSafeInteger(entry.compressedSize) && entry.compressedSize >= 0);
          requireTransfer(entry.uncompressedSize <= limits.member && entry.compressedSize <= limits.archive, "LIMIT_EXCEEDED");
          total += entry.uncompressedSize;
          requireTransfer(total <= limits.inventoryBytes, "LIMIT_EXCEEDED");
          if (directory) requireTransfer(entry.uncompressedSize === 0);
          else this.entries.set(name, entry);
          this.zip.readEntry();
        } catch (err) {
          fail(err);
        }
      };
      this.zip.on("entry", add).once("end", end).once("error", invalid);
      try { this.zip.readEntry(); } catch (err) { fail(err); }
    });
  }
  has(name: string): boolean { return this.entries.has(name); }
  first(): string | undefined { return this.order[0]; }
  isStored(name: string): boolean { return this.entries.get(name)?.compressionMethod === 0; }
  async read(name: string): Promise<Buffer> {
    requireTransfer(safeName(name) && !this.readNames.has(name));
    const entry = this.entries.get(name);
    requireTransfer(entry);
    this.readNames.add(name);
    const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
      this.zip.openReadStream(entry, (err, data) => err || !data ? reject(new TransferFault("INVALID_PACKAGE")) : resolve(data));
    });
    let size = 0;
    const parts: Buffer[] = [];
    for await (const data of stream) {
      requireTransfer(Buffer.isBuffer(data));
      size += data.length;
      requireTransfer(size <= limits.member, "LIMIT_EXCEEDED");
      requireTransfer(size <= entry.uncompressedSize);
      parts.push(data);
    }
    requireTransfer(size === entry.uncompressedSize);
    return Buffer.concat(parts, size);
  }
  close(): void { this.zip.close(); }
}
