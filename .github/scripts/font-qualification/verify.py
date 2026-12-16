"""Verify exact OFL source assets. Networking is opt-in; existing assets are never replaced."""
import argparse
import hashlib
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
REVISION = "99c71a05dd6b9e1224bd42d3ecef52ad91f72f65"
FIXTURE = "fb6461f675e86cd8e20ebde40994132a4f00701fbe366a433b1ac7c363a27432"
EXPECTED = {
    "atkinsonhyperlegible": ("modern", {"AtkinsonHyperlegible-"+s+".ttf" for s in ("Regular","Bold","Italic","BoldItalic")}),
    "atkinsonhyperlegiblenext": ("chrome", {"AtkinsonHyperlegibleNext"+s+"[wght].ttf" for s in ("","-Italic")}),
    "atkinsonhyperlegiblemono": ("mono", {"AtkinsonHyperlegibleMono"+s+"[wght].ttf" for s in ("","-Italic")}),
    "newsreader": ("literary", {"Newsreader"+s+"[opsz,wght].ttf" for s in ("","-Italic")}),
    "literata": ("warm", {"Literata"+s+"[opsz,wght].ttf" for s in ("","-Italic")}),
}

class VerificationError(Exception):
    def __init__(self, code, asset=None):
        self.code, self.asset = code, asset
        super().__init__(code)

def demand(ok):
    if not ok:
        raise VerificationError("manifest_invalid")

def validate_manifest():
    try:
        m = json.loads((ROOT/"sources.json").read_text(encoding="utf8"))
        demand(set(m) == {"revision","fixture_sha256","families"})
        demand(m["revision"] == REVISION and m["fixture_sha256"] == FIXTURE)
        demand(len(m["families"]) == 5 and {x["id"] for x in m["families"]} == set(EXPECTED))
        for f in m["families"]:
            id_ = f["id"]
            role, names = EXPECTED[id_]
            demand(set(f) == {"id","role","notice","faces"} and f["role"] == role)
            demand(len(f["faces"]) == len(names) and {a["filename"] for a in f["faces"]} == names)
            demand(f["notice"]["filename"] == "OFL.txt")
            for asset in [f["notice"], *f["faces"]]:
                name = asset["filename"]
                size = asset["size"]
                digest = asset["sha256"]
                demand(type(size) is int and 0 < size <= 1_000_000)
                demand(isinstance(digest,str) and re.fullmatch(r"[0-9a-f]{64}",digest))
                demand(asset["url"] == f"https://raw.githubusercontent.com/google/fonts/{REVISION}/ofl/{id_}/{quote(name)}")
                if name != "OFL.txt":
                    v, git = asset["version"], asset["git_blob"]
                    demand(isinstance(v,str) and len(v)<128 and isinstance(asset["name"],str) and
                           isinstance(asset["axes"],dict) and type(asset["glyphs"]) is int and asset["glyphs"] > 0)
                    demand(git is None or (isinstance(git,str) and re.fullmatch(r"[0-9a-f]{40}",git)))
        b = (ROOT/"golden.txt").read_bytes()
        demand(hashlib.sha256(b).hexdigest() == FIXTURE)
        s = b.decode("utf8").strip()
        demand(len(s.split("\n\n")) == 6 and len(re.findall("[A-Za-z]+(?:[’'-][A-Za-z]+)*",s)) == 500)
        return m
    except (OSError, AttributeError, ValueError, TypeError, KeyError):
        raise VerificationError("manifest_invalid") from None

class NeverRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(asset, label):
    try:
        opener = build_opener(NeverRedirect())
        request = Request(asset["url"], headers={"User-Agent":"Axis font source verification"})
        with opener.open(request,timeout=20) as response:
            if response.status != 200:
                raise VerificationError("source_unavailable",label)
            return response.read(asset["size"]+1)
    except (OSError, HTTPError, HTTPException, URLError):
        raise VerificationError("source_unavailable",label) from None

def check_bytes(data, asset, label):
    if len(data) != asset["size"] or hashlib.sha256(data).hexdigest() != asset["sha256"]:
        raise VerificationError("asset_mismatch",label)
    git = asset.get("git_blob")
    if git is not None and hashlib.sha1(("blob "+str(len(data))+"\0").encode()+data).hexdigest() != git:
        raise VerificationError("asset_mismatch",label)
    if asset["filename"] == "OFL.txt":
        if b"Copyright" not in data or b"SIL OPEN FONT LICENSE" not in data:
            raise VerificationError("asset_mismatch",label)

def read_regular(path, asset, label):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd,"rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                raise VerificationError("asset_mismatch",label)
            return f.read(asset["size"]+1)
    except FileNotFoundError:
        raise VerificationError("asset_missing",label) from None
    except OSError:
        raise VerificationError("asset_mismatch",label) from None

def verify_asset(path, asset, label, acquire):
    try:
        check_bytes(read_regular(path,asset,label),asset,label)
    except VerificationError as exc:
        if exc.code != "asset_missing" or not acquire:
            raise
        data = fetch(asset,label)
        check_bytes(data,asset,label)
        try:
            fd,temp = tempfile.mkstemp(prefix=".axis-font-",dir=path.parent)
            try:
                with os.fdopen(fd,"wb") as out:
                    out.write(data)
                try:
                    os.link(temp,path,follow_symlinks=False)
                except FileExistsError:
                    pass
            finally:
                os.unlink(temp)
            check_bytes(read_regular(path,asset,label),asset,label)
        except OSError:
            raise VerificationError("asset_mismatch",label) from None

def verify(m, root, acquire=False):
    if root.is_symlink():
        raise VerificationError("asset_mismatch")
    admitted=[]
    for f in m["families"]:
        directory=root/f["id"]
        if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
            raise VerificationError("asset_mismatch",f["id"])
        if acquire:
            try:
                directory.mkdir(parents=True,exist_ok=True)
            except OSError:
                raise VerificationError("asset_mismatch",f["id"]) from None
        for a in [f["notice"],*f["faces"]]:
            label=f["id"]+"/"+a["filename"]
            verify_asset(directory/a["filename"],a,label,acquire)
            admitted.append({"asset":label,"sha256":a["sha256"]})
    return {"status":"verified","revision":REVISION,"fixture_sha256":FIXTURE,"assets":admitted}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    args=parser.add_mutually_exclusive_group(required=True)
    args.add_argument("--assets",type=Path)
    args.add_argument("--manifest-check",action="store_true")
    parser.add_argument("--acquire",action="store_true")
    opts=parser.parse_args()
    if opts.manifest_check and opts.acquire:
        parser.error("--acquire requires --assets")
    try:
        m=validate_manifest()
        result={"status":"manifest_verified","revision":REVISION,"families":5,"faces":12,"fixture_sha256":FIXTURE}
        if opts.assets is not None:
            result=verify(m,opts.assets,opts.acquire)
        print(json.dumps(result,ensure_ascii=True))
        return 0
    except VerificationError as exc:
        print(json.dumps({"status":"refused","error":exc.code,"asset":exc.asset},ensure_ascii=True),file=sys.stderr)
        return 1

if __name__=="__main__":
    raise SystemExit(main())
