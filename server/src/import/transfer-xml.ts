import { SaxesParser } from "saxes";
import { limits, requireTransfer, TransferFault } from "./transfer-contract.js";
import type { TransferPackage } from "./transfer-package.js";

export type TransferXml = {
  ns: string;
  tag: string;
  attrs: Map<string, string>;
  children: Array<TransferXml | string>;
};
export const XML = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  docRel: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/",
  content: "http://schemas.openxmlformats.org/package/2006/content-types",
  ocf: "urn:oasis:names:tc:opendocument:xmlns:container",
  opf: "http://www.idpf.org/2007/opf",
  dc: "http://purl.org/dc/elements/1.1/",
  html: "http://www.w3.org/1999/xhtml",
  epub: "http://www.idpf.org/2007/ops"
} as const;

export function isTag(node: TransferXml, ns: string, tag: string): boolean {
  return node.ns === ns && node.tag === tag;
}
export function childElements(node: TransferXml): TransferXml[] {
  return node.children.filter((x): x is TransferXml => typeof x !== "string");
}
export function named(node: TransferXml, ns: string, tag: string): TransferXml[] {
  return childElements(node).filter(x => isTag(x, ns, tag));
}
export function single<T>(xs: readonly T[]): T {
  requireTransfer(xs.length === 1);
  return xs[0]!;
}
export function optional<T>(xs: readonly T[]): T | undefined {
  requireTransfer(xs.length <= 1);
  return xs[0];
}
export function attr(node: TransferXml, tag: string, ns = ""): string | undefined {
  return node.attrs.get(ns + "\u0000" + tag);
}
export function textLeaf(node: TransferXml): string {
  requireTransfer(node.children.every(x => typeof x === "string"), "UNSUPPORTED_SOURCE");
  return node.children.join("");
}
export function requireStructure(node: TransferXml): void {
  requireTransfer(node.children.every(x => typeof x !== "string" || /^[\t\r\n ]*$/u.test(x)), "UNSUPPORTED_SOURCE");
}

export class TransferXmlReader {
  private events = 0;
  constructor(private readonly pkg: TransferPackage) {}
  private count(): void {
    requireTransfer(++this.events <= limits.xmlEvents, "LIMIT_EXCEEDED");
  }
  async read(path: string, ns: string, tag: string, xhtml = false): Promise<TransferXml> {
    let source = new TextDecoder("utf-8", { fatal: true }).decode(await this.pkg.read(path));
    if (xhtml) source = source.replace(/^(<\?xml[^>]+\?>\s*)?<!DOCTYPE html>/u, (_, prefix: string | undefined) => prefix ?? "");
    const parser = new SaxesParser({ xmlns: true, forceXMLVersion: true, defaultXMLVersion: "1.0" });
    const stack: TransferXml[] = [];
    let root: TransferXml | undefined;
    parser.on("error", () => { throw new TransferFault("INVALID_PACKAGE"); });
    parser.on("doctype", () => { throw new TransferFault("UNSUPPORTED_SOURCE"); });
    parser.on("xmldecl", ({ encoding }) => requireTransfer(encoding === undefined || /^utf-8$/iu.test(encoding)));
    parser.on("processinginstruction", () => { throw new TransferFault("UNSUPPORTED_SOURCE"); });
    parser.on("opentag", nt => {
      this.count();
      requireTransfer(stack.length < limits.xmlDepth, "LIMIT_EXCEEDED");
      const attributes = new Map<string, string>();
      for (const a of Object.values(nt.attributes)) attributes.set(a.uri + "\u0000" + a.local, a.value);
      const n: TransferXml = { ns: nt.uri, tag: nt.local, attrs: attributes, children: [] };
      if (stack.length) stack.at(-1)!.children.push(n);
      else { requireTransfer(!root); root = n; }
      stack.push(n);
    });
    parser.on("closetag", () => { stack.pop(); });
    const addText = (value: string) => {
      this.count();
      if (stack.length) stack.at(-1)!.children.push(value);
    };
    parser.on("text", addText);
    parser.on("cdata", addText);
    parser.write(source).close();
    requireTransfer(root && isTag(root, ns, tag));
    return root;
  }
}
