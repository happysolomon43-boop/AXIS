import { limits, requireTransfer, type Readback, type TransferItem } from "./transfer-contract.js";
import { memberTarget, type TransferPackage } from "./transfer-package.js";
import {
  attr, childElements, isTag, named, optional, requireStructure,
  single, textLeaf, TransferXmlReader, XML, type TransferXml
} from "./transfer-xml.js";

function relativeEntry(root: TransferXml, role: string, parent: string): string | null {
  const r = optional(named(root, XML.rel, "Relationship").filter(x => attr(x, "Type") === XML.docRel + role));
  if (!r) return null;
  requireTransfer(!attr(r, "TargetMode") || attr(r, "TargetMode") === "Internal", "UNSUPPORTED_SOURCE");
  const ref = attr(r, "Target");
  requireTransfer(ref);
  return memberTarget(parent, ref);
}

function noPropertyRevisions(n: TransferXml): void {
  requireTransfer(n.ns === XML.w && !n.tag.endsWith("Change") && !/^(?:ins|del|moveFrom|moveTo)/u.test(n.tag),
    "UNSUPPORTED_SOURCE");
  for (const child of childElements(n)) noPropertyRevisions(child);
}

function wordRun(node: TransferXml, deleted: boolean): string {
  requireTransfer(isTag(node, XML.w, "r"), "UNSUPPORTED_SOURCE");
  requireStructure(node);
  let text = "";
  for (const item of childElements(node)) {
    requireTransfer(item.ns === XML.w, "UNSUPPORTED_SOURCE");
    if (item.tag === "rPr") noPropertyRevisions(item);
    else if (item.tag === (deleted ? "delText" : "t")) text += textLeaf(item);
    else if (item.tag === "tab" || item.tag === "br" || item.tag === "cr") {
      requireStructure(item);
      requireTransfer(childElements(item).length === 0, "UNSUPPORTED_SOURCE");
      const kind = attr(item, "type", XML.w);
      requireTransfer(kind === undefined || kind === "textWrapping", "UNSUPPORTED_SOURCE");
      text += item.tag === "tab" ? "\t" : "\n";
    } else requireTransfer(false, "UNSUPPORTED_SOURCE");
  }
  return text;
}

async function getStyles(pkg: TransferPackage, xml: TransferXmlReader, path: string): Promise<Map<string, boolean>> {
  const slash = path.lastIndexOf("/");
  const relPath = path.slice(0, slash + 1) + "_rels/" + path.slice(slash + 1) + ".rels";
  const levels = new Map<string, boolean>();
  if (!pkg.has(relPath)) return levels;
  const rels = await xml.read(relPath, XML.rel, "Relationships");
  const part = relativeEntry(rels, "styles", path);
  if (!part) return levels;
  const styles = await xml.read(part, XML.w, "styles");
  for (const node of named(styles, XML.w, "style")) {
    const id = attr(node, "styleId", XML.w);
    requireTransfer(id && !levels.has(id));
    if (attr(node, "type", XML.w) !== "paragraph") continue;
    const props = optional(named(node, XML.w, "pPr"));
    const level = props && optional(named(props, XML.w, "outlineLvl"));
    levels.set(id, level !== undefined && attr(level, "val", XML.w) === "0");
  }
  return levels;
}

function readParagraph(p: TransferXml, path: string, position: number, styles: Map<string, boolean>): TransferItem {
  requireTransfer(isTag(p, XML.w, "p"), "UNSUPPORTED_SOURCE");
  requireStructure(p);
  const props = optional(named(p, XML.w, "pPr"));
  let heading = false;
  if (props) {
    noPropertyRevisions(props);
    const level = optional(named(props, XML.w, "outlineLvl"));
    const style = optional(named(props, XML.w, "pStyle"));
    const styleId = style && attr(style, "val", XML.w);
    if (style) requireTransfer(styleId && styles.has(styleId), "UNSUPPORTED_SOURCE");
    heading = level ? attr(level, "val", XML.w) === "0" : styleId !== undefined && styles.get(styleId) === true;
  }
  const original: string[] = [];
  const accepted: string[] = [];
  let hasRevision = false;
  for (const node of childElements(p)) {
    requireTransfer(node.ns === XML.w, "UNSUPPORTED_SOURCE");
    if (node.tag === "pPr") continue;
    if (node.tag === "r") {
      const line = wordRun(node, false);
      original.push(line); accepted.push(line);
    } else if (node.tag === "ins" || node.tag === "del") {
      requireStructure(node);
      const children = childElements(node);
      requireTransfer(children.length > 0, "UNSUPPORTED_SOURCE");
      hasRevision = true;
      for (const run of children) {
        if (node.tag === "ins") accepted.push(wordRun(run, false));
        else original.push(wordRun(run, true));
      }
    } else requireTransfer(false, "UNSUPPORTED_SOURCE");
  }
  return {
    id: `p:${path}:${position}`, partPath: path, position, role: heading ? "heading" : "paragraph",
    text: original.join(""), acceptedText: hasRevision ? accepted.join("") : null
  };
}

export async function readWord(pkg: TransferPackage, xml: TransferXmlReader): Promise<Readback> {
  requireTransfer(pkg.has("_rels/.rels") && pkg.has("[Content_Types].xml") && !pkg.has("mimetype"), "FORMAT_MISMATCH");
  const root = await xml.read("_rels/.rels", XML.rel, "Relationships");
  const main = relativeEntry(root, "officeDocument", ".rels");
  requireTransfer(main, "FORMAT_MISMATCH");
  const types = await xml.read("[Content_Types].xml", XML.content, "Types");
  const mainType = single(named(types, XML.content, "Override").filter(n => attr(n, "PartName") === "/" + main));
  requireTransfer(attr(mainType, "ContentType") === "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
    "UNSUPPORTED_SOURCE");
  const styles = await getStyles(pkg, xml, main);
  const word = await xml.read(main, XML.w, "document");
  const body = single(named(word, XML.w, "body"));
  requireStructure(body);
  const items: TransferItem[] = [];
  for (const item of childElements(body)) {
    if (isTag(item, XML.w, "sectPr")) { noPropertyRevisions(item); continue; }
    requireTransfer(items.length < limits.items, "LIMIT_EXCEEDED");
    items.push(readParagraph(item, main, items.length, styles));
  }
  return { documentTitle: null, items };
}
