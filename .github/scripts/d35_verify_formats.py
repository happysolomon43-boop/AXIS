"""Check two pinned, synthetic real-export fixtures; not a product file reader."""

import hashlib
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath

FIXTURES = Path(__file__).resolve().parent / "d35-fixtures"
DOCX = "558b1d2751d0f93907b271808ba4793c728d7009d5531c310255f68aa0e54184"
EPUB = "9a2e4a6ff8bcb15d1abc93d0c2d14b9165f8825d40b62bac70d89edb57264fab"
MAX_ARCHIVE = 1_048_576
MAX_MEMBER = 262_144
MAX_TOTAL = 2_097_152
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
OCF = "{urn:oasis:names:tc:opendocument:xmlns:container}"
OPF = "{http://www.idpf.org/2007/opf}"
DC = "{http://purl.org/dc/elements/1.1/}"
XHTML = "{http://www.w3.org/1999/xhtml}"
EPUB_ATTR = "{http://www.idpf.org/2007/ops}"
NAME_SEGMENT = re.compile(r"[A-Za-z0-9._-]+", re.ASCII)


class FixtureInvalid(ValueError):
    """Container, source shape, or I/O did not meet the fixture contract."""


class FixtureIdentity(ValueError):
    """Bytes did not match the pin."""


class FixtureExpectation(ValueError):
    """Admitted data did not yield the independently reviewed values."""


def need(valid):
    if not valid:
        raise FixtureInvalid()


def one(items):
    rows = list(items)
    need(len(rows) == 1)
    return rows[0]


def name_ok(name, *, opc=False):
    if opc and name == "[Content_Types].xml":
        return True
    return isinstance(name, str) and all(
        part not in (".", "..") and NAME_SEGMENT.fullmatch(part)
        for part in name.split("/")
    )


def target(part, relative):
    need(name_ok(relative))
    parent = PurePosixPath(part).parent
    name = (parent / relative).as_posix()
    need(name_ok(name))
    return name


class Package:
    """Context-managed ZIP built only after a manifest digest was matched."""

    def __init__(self, path, expected):
        with path.open("rb") as f:
            raw = f.read(MAX_ARCHIVE + 1)
        need(len(raw) <= MAX_ARCHIVE)
        if hashlib.sha256(raw).hexdigest() != expected:
            raise FixtureIdentity()
        self.archive = zipfile.ZipFile(io.BytesIO(raw))
        try:
            rows = self.archive.infolist()
            need(len(rows) <= 32)
            self.order = [i.filename for i in rows]
            need(len(set(self.order)) == len(rows))
            need(sum(i.file_size for i in rows) <= MAX_TOTAL)
            for info in rows:
                need(name_ok(info.orig_filename, opc=True) and info.filename == info.orig_filename)
                need(not info.is_dir() and not (info.flag_bits & 1))
                need(((info.external_attr >> 16) & 0o170000) != 0o120000)
                need(info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
                need(info.file_size <= MAX_MEMBER)
        except Exception:
            self.archive.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.archive.close()

    def read(self, name):
        need(name_ok(name, opc=True) and name in self.order)
        with self.archive.open(name) as member:
            data = member.read(MAX_MEMBER + 1)
        need(len(data) <= MAX_MEMBER and len(data) == self.archive.getinfo(name).file_size)
        return data

    def xml(self, name, root, *, html=False):
        source = self.read(name).decode("utf-8", errors="strict")
        if html:
            source = re.sub(r"^(<\?xml[^>]+\?>\s*)?<!DOCTYPE html>",
                            lambda match: match[1] or "", source, count=1)
        need(not re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", source, re.IGNORECASE))
        node = ET.fromstring(source)
        need(node.tag == root)
        return node


def relation(package, part, role):
    if part is None:
        list_path = "_rels/.rels"
        origin = ".rels"
    else:
        path = PurePosixPath(part)
        list_path = (path.parent / "_rels" / (path.name + ".rels")).as_posix()
        origin = part
    xml = package.xml(list_path, REL + "Relationships")
    rel = one(x for x in xml.findall(REL + "Relationship")
              if x.get("Type") == REL_TYPE + role)
    need(rel.get("TargetMode", "Internal") == "Internal")
    return target(origin, rel.get("Target"))


def exact_children(node, allowed):
    need(all(element.tag in allowed for element in node))


def run_text(run, text_tag):
    need(run.tag == W + "r")
    exact_children(run, {W + "rPr", text_tag})
    for formatting in run.findall(W + "rPr"):
        need(all(not child.tag.endswith("Change") for child in formatting.iter()))
    strings = run.findall(text_tag)
    need(strings and all(len(item) == 0 for item in strings))
    return "".join(item.text or "" for item in strings)


def read_docx(package):
    part = relation(package, None, "officeDocument")
    styles_part = relation(package, part, "styles")
    style_root = package.xml(styles_part, W + "styles")
    style_by_id = {}
    for style in style_root.findall(W + "style"):
        name = style.get(W + "styleId")
        need(bool(name) and name not in style_by_id)
        style_by_id[name] = style
    doc = package.xml(part, W + "document")
    body = one(doc.findall(W + "body"))
    exact_children(body, {W + "p", W + "sectPr"})
    need(all(not any(item.tag.endswith("Change") for item in node.iter())
             for node in body.findall(W + "sectPr")))
    rows = []
    for n, para in enumerate(body.findall(W + "p"), 1):
        exact_children(para, {W + x for x in ("pPr", "r", "del", "ins")})
        props = one(para.findall(W + "pPr"))
        exact_children(props, {W + x for x in ("pStyle", "bidi", "spacing", "ind", "rPr")})
        need(all(not item.tag.endswith("Change") for item in props.iter()))
        style_id = one(props.findall(W + "pStyle")).get(W + "val")
        need(style_id in style_by_id)
        levels = style_by_id[style_id].findall(W + "pPr/" + W + "outlineLvl")
        need(len(levels) <= 1)
        heading = bool(levels and levels[0].get(W + "val") == "0")
        original, accepted = [], []
        for entry in para:
            if entry.tag == W + "r":
                text = run_text(entry, W + "t")
                original.append(text)
                accepted.append(text)
            if entry.tag == W + "del":
                need(len(entry) > 0)
                original.extend(run_text(run, W + "delText") for run in entry)
            if entry.tag == W + "ins":
                need(len(entry) > 0)
                accepted.extend(run_text(run, W + "t") for run in entry)
        rows.append((part, n, heading, "".join(original), "".join(accepted)))
    return rows


def leaf(element):
    need(len(element) == 0 and element.text is not None)
    return element.text


def read_epub(package):
    need(package.order and package.order[0] == "mimetype")
    entry = package.archive.getinfo("mimetype")
    need(entry.compress_type == zipfile.ZIP_STORED)
    need(package.read("mimetype") == b"application/epub+zip")
    container = package.xml("META-INF/container.xml", OCF + "container")
    root_file = one(container.findall(OCF + "rootfiles/" + OCF + "rootfile"))
    need(root_file.get("media-type") == "application/oebps-package+xml")
    part = root_file.get("full-path")
    need(name_ok(part))
    opf = package.xml(part, OPF + "package")
    title = leaf(one(opf.findall(OPF + "metadata/" + DC + "title")))
    manifest = {}
    for entry in one(opf.findall(OPF + "manifest")).findall(OPF + "item"):
        item_id = entry.get("id")
        need(bool(item_id) and item_id not in manifest)
        manifest[item_id] = entry
    rows, seen = [], set()
    for ref in one(opf.findall(OPF + "spine")).findall(OPF + "itemref"):
        need(ref.get("linear", "yes") == "yes")
        ident = ref.get("idref")
        need(ident in manifest)
        item = manifest[ident]
        need(item.get("media-type") == "application/xhtml+xml")
        path = target(part, item.get("href"))
        need(path not in seen)
        seen.add(path)
        page = package.xml(path, XHTML + "html", html=True)
        body = one(page.findall(XHTML + "body"))
        literal = body.get(EPUB_ATTR + "type")
        need(literal in ("frontmatter", "bodymatter"))
        exact_children(body, {XHTML + "section"})
        sec = one(body.findall(XHTML + "section"))
        exact_children(sec, {XHTML + "h1", XHTML + "p"})
        heading = leaf(one(sec.findall(XHTML + "h1")))
        if literal == "frontmatter":
            need(sec.get(EPUB_ATTR + "type") == "titlepage")
            rows.append((path, literal, heading, ()))
        else:
            rows.append((path, literal, heading, tuple(leaf(p) for p in sec.findall(XHTML + "p"))))
    return title, rows


DOCX_KNOWN = [
    ("word/document.xml", 1, True, "North Lantern", "North Lantern"),
    ("word/document.xml", 2, False, "The red light stayed.", "The blue light stayed."),
    ("word/document.xml", 3, True, "South Lantern", "South Lantern"),
    ("word/document.xml", 4, False, "The café stayed quiet.", "The café stayed quiet."),
]
EPUB_KNOWN = ("Lanterns", [
    ("EPUB/text/title_page.xhtml", "frontmatter", "Lanterns", ()),
    ("EPUB/text/ch001.xhtml", "bodymatter", "North Lantern", ("Café by the shore.",)),
    ("EPUB/text/ch002.xhtml", "bodymatter", "South Lantern", ("A bell at noon.",)),
])


def verify():
    with Package(FIXTURES / "tracked-source.docx", DOCX) as docx:
        if read_docx(docx) != DOCX_KNOWN:
            raise FixtureExpectation()
    with Package(FIXTURES / "spine-source.epub", EPUB) as epub:
        if read_epub(epub) != EPUB_KNOWN:
            raise FixtureExpectation()
    return {"docx_sha256": DOCX, "epub_sha256": EPUB, "result": "verified"}


def main(args):
    if args:
        print("usage: d35_verify_formats.py", file=sys.stderr)
        return 2
    try:
        result = verify()
    except FixtureIdentity:
        print("D35_FIXTURE_IDENTITY", file=sys.stderr)
    except FixtureExpectation:
        print("D35_FIXTURE_EXPECTATION", file=sys.stderr)
    except (FixtureInvalid, OSError, KeyError, UnicodeError, ET.ParseError,
            zipfile.BadZipFile, RuntimeError, NotImplementedError):
        print("D35_FIXTURE_INVALID", file=sys.stderr)
    else:
        print(json.dumps(result, sort_keys=True, separators=(",", ":")))
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
