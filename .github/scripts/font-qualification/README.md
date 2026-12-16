# Qualifying font sources (development only)

The program verifies the requested five named families against an exact
Google Fonts source revision. The asset lock lists publisher URLs and byte
digests for twelve unmodified source TTFs and the five matching SIL OFL 1.1
notices. Use the pinned notices alongside the verified files. The application
does **not** fetch, bundle or activate these files.

From the repository root:

    python3 .github/scripts/font-qualification/verify.py --assets /tmp/axis-fonts
    python3 .github/scripts/font-qualification/verify.py --assets /tmp/axis-fonts --acquire
    AXIS_BROWSER_MODULE=/path/to/playwright/index.mjs node .github/scripts/font-qualification/measure.mjs --assets /tmp/axis-fonts --out /tmp/axis-font-report.json

The first form never makes a network request. The acquire form downloads
missing pinned files only and refuses to overwrite a mismatched one. The
browser proof uses an isolated Playwright 1.51.1 installation with Chromium and
blocks all HTTP font loads. The checked-in public-safe sample is fixed at 500
words; do not change it to pass calibration. Report outcome distinguishes valid
asset bytes from measured line bounds. Add `--strict` to fail on any nominal
source-measure case. Use a fresh output path. Even a green source-only measure
is not proof about separately built and served production assets.
