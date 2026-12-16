import { limits, requireTransfer, type Readback, type TransferItem } from "./transfer-contract.js";
import { memberTarget, type TransferPackage } from "./transfer-package.js";
import {
  attr, childElements, isTag, named, requireStructure, single, textLeaf, TransferXmlReader, XML, type TransferXml
} from "./transfer-xml.js";

const ACTIVE = new Set(["script", "iframe", "embed", "object", "form", "base"]);
function scrubActive(node: TransferXml): void {
  requireTransfer(!(node.ns === XML.html && ACTIVE.has(node.tag)) &&
    [...node.attrs.keys()].every(k => !k.startsWith("\u0000on")), "UNSUPPORTED_SOURCE");
  for (const child of childElements(node)) scrubActive(child);
}
function bodyBlocks(node: TransferXml, texts: string[]): void {
  requireStructure(node);
  for (const child of childElements(node)) {
    requireTransfer(child.ns === XML.html, "UNSUPPORTED_SOURCE");
    if (["section", "article", "div"].includes(child.tag)) bodyBlocks(child, texts);
    else if (/^h[1-6]$/u.test(child.tag) || child.tag === "p") texts.push(textLeaf(child));
    else requireTransfer(false, "UNSUPPORTED_SOURCE");
  }
}
function bodyRole(type?: string): "chapter" | "frontmatter" | "backmatter" {
  if (type === "frontmatter" || type === "backmatter") return type;
  requireTransfer(type === undefined || type === "bodymatter", "UNSUPPORTED_SOURCE");
  return "chapter";
}

export async function readEpub(pkg: TransferPackage, xml: TransferXmlReader): Promise<Readback> {
  requireTransfer(pkg.first() === "mimetype" && pkg.isStored("mimetype"), "FORMAT_MISMATCH");
  requireTransfer((await pkg.read("mimetype")).equals(Buffer.from("application/epub+zip")), "FORMAT_MISMATCH");
  const container = await xml.read("META-INF/container.xml", XML.ocf, "container");
  const root = single(named(single(named(container, XML.ocf, "rootfiles")), XML.ocf, "rootfile"));
  const declared = attr(root, "full-path");
  requireTransfer(declared && attr(root, "media-type") === "application/oebps-package+xml");
  const part = memberTarget("root.opf", declared);
  const opf = await xml.read(part, XML.opf, "package");
  const title = textLeaf(single(named(single(named(opf, XML.opf, "metadata")), XML.dc, "title")));
  const manifest = new Map<string, TransferXml>();
  for (const entry of named(single(named(opf, XML.opf, "manifest")), XML.opf, "item")) {
    const id = attr(entry, "id");
    requireTransfer(id && !manifest.has(id));
    manifest.set(id, entry);
  }
  const seen = new Set<string>();
  const ids = new Set<string>();
  const items: TransferItem[] = [];
  const spine = single(named(opf, XML.opf, "spine"));
  requireStructure(spine);
  for (const ref of childElements(spine)) {
    requireTransfer(items.length < limits.items, "LIMIT_EXCEEDED");
    requireTransfer(isTag(ref, XML.opf, "itemref"), "UNSUPPORTED_SOURCE");
    const linear = attr(ref, "linear");
    requireTransfer(linear === undefined || linear === "yes", "UNSUPPORTED_SOURCE");
    const id = attr(ref, "idref");
    requireTransfer(id && !ids.has(id));
    ids.add(id);
    const item = manifest.get(id);
    requireTransfer(item);
    requireTransfer(attr(item, "media-type") === "application/xhtml+xml", "UNSUPPORTED_SOURCE");
    const relative = attr(item, "href");
    requireTransfer(relative);
    const path = memberTarget(part, relative);
    requireTransfer(!seen.has(path));
    seen.add(path);
    const page = await xml.read(path, XML.html, "html", true);
    scrubActive(page);
    const body = single(named(page, XML.html, "body"));
    const role = bodyRole(attr(body, "type", XML.epub));
    const blocks: string[] = [];
    bodyBlocks(body, blocks);
    requireTransfer(blocks.length > 0, "UNSUPPORTED_SOURCE");
    items.push({ id: "spine:" + id, partPath: path, position: items.length, role,
      text: blocks.join("\n"), acceptedText: null });
  }
  requireTransfer(items.length > 0, "UNSUPPORTED_SOURCE");
  return { documentTitle: title, items };
}
