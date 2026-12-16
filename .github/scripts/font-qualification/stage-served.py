"""Create or verify three private development WOFF2 faces from D38's exact pins."""
import argparse
import hashlib
import io
import json
import subprocess
import sys
from pathlib import Path

import brotli
import fontTools
from fontTools.ttLib import TTFont, woff2

HERE = Path(__file__).resolve().parent
ROLES = {"literary", "modern", "warm"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fail(reason):
    raise ValueError(reason)


def head_proof(raw):
    if len(raw) != 54:
        fail("head_shape")
    result = bytearray(raw)
    result[8:12] = bytes(4)  # SFNT checkSumAdjustment.
    flags = int.from_bytes(result[16:18], "big")
    result[16:18] = (flags & ~0x0800).to_bytes(2, "big")  # WOFF compression marker.
    return result


def compile_face(source):
    with io.BytesIO() as out:
        woff2.compress(io.BytesIO(source), out, transform_tables=set())
        compiled = out.getvalue()
    with TTFont(io.BytesIO(source)) as before, TTFont(io.BytesIO(compiled)) as after:
        original, staged = set(before.reader.keys()), set(after.reader.keys())
        if original - staged - {"DSIG"} or staged - original:
            fail("compiled_table_inventory")
        for key in sorted(staged):
            a, b = before.getTableData(key), after.getTableData(key)
            if (head_proof(a) != head_proof(b) if key == "head" else a != b):
                fail("compiled_table_mismatch:" + key)
    return compiled


def prepare(assets):
    if fontTools.__version__ != "4.61.1" or brotli.__version__ != "1.1.0":
        fail("unpinned_compressor")
    source_check = subprocess.run(
        [sys.executable, str(HERE / "verify.py"), "--assets", str(assets)],
        capture_output=True, check=True, text=True
    )
    receipt = json.loads(source_check.stdout)
    if receipt["status"] != "verified" or len(receipt["assets"]) != 17:
        fail("source_verification_failed")
    pinned = {entry["asset"]: entry["sha256"] for entry in receipt["assets"]}
    manifest = json.loads((HERE / "sources.json").read_text(encoding="utf-8"))
    fonts, files = {}, {}
    for family in manifest["families"]:
        role = family["role"]
        if role not in ROLES:
            continue
        normal = [
            face for face in family["faces"]
            if face["filename"].endswith("-Regular.ttf") or ("[" in face["filename"] and "-Italic" not in face["filename"])
        ]
        if len(normal) != 1 or role in fonts:
            fail("source_roles")
        asset = family["id"] + "/" + normal[0]["filename"]
        notice = family["id"] + "/" + family["notice"]["filename"]
        source, license_text = (assets / asset).read_bytes(), (assets / notice).read_bytes()
        if sha(source) != pinned[asset] or sha(license_text) != pinned[notice]:
            fail("source_changed")
        compiled = compile_face(source)
        filename, license_name = role + ".woff2", role + ".OFL.txt"
        files[filename], files[license_name] = compiled, license_text
        axis = normal[0]["axes"].get("wght")
        fonts[role] = {"filename": filename, "source": asset, "source_sha256": pinned[asset],
                       "served_sha256": sha(compiled), "notice": license_name, "notice_sha256": pinned[notice],
                       "weight": f"{axis[0]:g} {axis[2]:g}" if axis else "400"}
    if set(fonts) != ROLES:
        fail("source_roles")
    proof = {"source_revision": receipt["revision"], "fixture_sha256": receipt["fixture_sha256"],
             "compiler": {"fonttools": "4.61.1", "brotli": "1.1.0", "woff2_transforms": []}, "roles": fonts}
    files["stage.json"] = (json.dumps(proof, indent=2, sort_keys=True) + "\n").encode()
    return proof, files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets", required=True, type=Path)
    parser.add_argument("--stage", required=True, type=Path)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    proof, files = prepare(args.assets.resolve())
    stage = args.stage
    if args.verify:
        if stage.is_symlink() or set(x.name for x in stage.iterdir()) != set(files):
            fail("staged_inventory")
        for name, content in files.items():
            path = stage / name
            if path.is_symlink() or not path.is_file() or path.read_bytes() != content:
                fail("staged_asset_mismatch:" + name)
    else:
        stage.mkdir(parents=False, exist_ok=False)
        for name, content in files.items():
            with (stage / name).open("xb") as out:
                out.write(content)
    print(json.dumps(proof, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(json.dumps({"status": "refused", "error": str(error).splitlines()[0]}), file=sys.stderr)
        raise SystemExit(1)
