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
sys.exit("Native Chromium context menu command not exposed: " + label)
