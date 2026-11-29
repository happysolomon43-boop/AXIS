"""Find an actual visible Chromium menu item through the desktop accessibility bus."""
import sys
import time
import pyatspi

label = sys.argv[1]
for _ in range(24):
    queue = [pyatspi.Registry.getDesktop(0)]
    while queue:
        node = queue.pop()
        try:
            state = node.getState()
            if (node.getRole() == pyatspi.ROLE_MENU_ITEM
                and node.name.split("\t")[0].strip() == label
                and state.contains(pyatspi.STATE_SHOWING)
                and state.contains(pyatspi.STATE_ENABLED)):
                extents = node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
                if extents.width > 0 and extents.height > 0:
                    print(extents.x + extents.width // 2, extents.y + extents.height // 2)
                    sys.exit(0)
            queue.extend(node.getChildAtIndex(i) for i in range(node.childCount))
        except (RuntimeError, AttributeError, NotImplementedError):
            continue
    time.sleep(.1)
# Some Chromium Views menus are native X11 windows but absent from AT-SPI.
# Locate the actual visible English label using the reference glyph shapes
# captured in the D24 browser fixture, never a DOM replacement.
from PIL import Image
import re
import subprocess
import tempfile
from pathlib import Path

references = {
    "Cut": (
        "..#####............##..",
        ".###..##...........##..",
        "##........##...##.#####",
        "##........##...##..##..",
        "#.........##...##..##..",
        "#.........##...##..##..",
        "##........##...##..##..",
        "##........##...##..##..",
        ".###..##...#...##..##..",
        "..#####....######...###",
    ),
    "Copy": (
        "..#####............................",
        ".###..##...........................",
        "##.........####....######...#....##",
        "##........##..##...###..##..#....#.",
        "#.........##...##..##....#..##...#.",
        "#.........#....##..##....#...#..##.",
        "##........#....##..##....#...##.#..",
        "##........#....##..##....#....###..",
        ".###..##..##..##...###..##....##...",
        "..#####....####....######.....##...",
        "...................##.........##...",
        "...................##.........#....",
        "...................##.......##.....",
    ),
    "Paste": (
        "######..................##..........",
        "##..###.................##..........",
        "##...##..####.....####.#####...###..",
        "##...##.....##...#......##...##...#.",
        "##...##......#...#......##...#.....#",
        "######...#####...###....##...#######",
        "##......##...#.....###..##...#......",
        "##......#....#.......##.##...##.....",
        "##......##..##.......##.##....#.....",
        "##.......#####...#####...###...####.",
    ),
}

def similarity(mask, reference):
    w, h = len(reference[0]), len(reference)
    if abs(mask.width-w)>4 or abs(mask.height-h)>3:
        return 0
    expected = {(x,y) for y,row in enumerate(reference) for x,c in enumerate(row) if c=="#"}
    scaled = mask.resize((w,h), Image.Resampling.NEAREST)
    actual = {(x,y) for y in range(h) for x in range(w) if scaled.getpixel((x,y))}
    return len(actual & expected)/len(actual | expected)

def visible_labels(image, bounds):
    x,y,w,h = bounds
    if not (0<=x<x+w<=image.width and 0<=y<y+h<=image.height):
        return []
    region = image.crop((x+12,y+2,x+116,y+min(h-2,240))).convert("L")
    mask = region.point(lambda v: 255 if v<150 else 0)
    found = []
    start = None
    for row in range(mask.height+1):
        ink = row<mask.height and mask.crop((0,row,mask.width,row+1)).getbbox() is not None
        if ink and start is None:
            start=row
        if not ink and start is not None:
            band=mask.crop((0,start,mask.width,row))
            box=band.getbbox()
            if box:
                glyph=band.crop(box)
                scores=sorted(((similarity(glyph,ref),name) for name,ref in references.items()),reverse=True)
                if scores[0][0]>=.62 and scores[0][0]-scores[1][0]>=.12:
                    name=scores[0][1]
                    enabled=region.crop((box[0],start,box[2],row)).getextrema()[0]<=105
                    found.append((name,enabled,x+12+(box[0]+box[2])//2,y+2+(start+row)//2))
            start=None
    return found

def popup_bounds():
    tree=subprocess.check_output(["xwininfo","-root","-tree"],text=True)
    for line in tree.splitlines():
        match=re.match(r"^\s{5}(0x[0-9a-f]+) \(has no name\):.*? (\d+)x(\d+)\+(-?\d+)\+(-?\d+) ",line)
        if not match:
            continue
        ident,w,h,x,y=match.groups()
        w,h,x,y=map(int,(w,h,x,y))
        if not (240<=w<=640 and 140<=h<=900):
            continue
        details=subprocess.check_output(["xwininfo","-id",ident],text=True)
        if "Map State: IsViewable" in details:
            yield x,y,w,h

with tempfile.TemporaryDirectory() as tmp:
    screenshot=Path(tmp)/"desktop.png"
    subprocess.run(["scrot",str(screenshot)],check=True,timeout=3)
    matches=[]
    with Image.open(screenshot) as image:
        for bounds in popup_bounds():
            labels=visible_labels(image,bounds)
            # Selected-text menu presents the exact three commands. A collapsed
            # caret can omit or disable Cut/Copy, but Paste remains visible.
            names=[item[0] for item in labels]
            if label in ("Cut","Copy") and names[:3]!=["Cut","Copy","Paste"]:
                continue
            matches.extend((x,y) for name,enabled,x,y in labels if name==label and enabled)
    if len(matches)==1:
        print(*matches[0])
        sys.exit(0)
sys.exit("Native Chromium context menu command not uniquely visible: "+label)
