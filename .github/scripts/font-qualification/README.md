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

## D51: exact served development WOFF2 calibration

This is a **local diagnostic**, not a font deployment. It stages only the regular
body faces for Literary, Modern and Warm. It never bundles files or updates app
tokens and does not prove metric-matched fallbacks or other face coverage.

1. Use the verified pins above. In an isolated development environment install
   FontTools 4.61.1 and Brotli 1.1.0 and have the same Chromium/Playwright
   measurement tooling available. New WOFF2 files are not checked into this
   repository. Keep pinned OFL notices alongside them in the diagnostic folder.
2. Use a fresh diagnostic directory and a fresh report path:

       python3 .github/scripts/font-qualification/stage-served.py --assets /tmp/axis-fonts --stage /tmp/axis-font-stage
       AXIS_BROWSER_MODULE=/path/to/playwright/index.mjs node .github/scripts/font-qualification/qualify-served.mjs --assets /tmp/axis-fonts --stage /tmp/axis-font-stage --out /tmp/axis-served-measure.json

The compressor is pinned and disables WOFF2 table transforms. The verifier
recreates the artefacts, checks decoded tables (only checksum, the WOFF bit and
an obsolete source DSIG are excepted) and validates the notices. The measurement
serves the exact checked payloads over loopback, verifies browser response
hashes and refuses external requests. It rejects missing or duplicate cases and
picks the closest bounded width that meets **every** size/theme within each
profile. A null width means none qualifies. A separate blocked-font test
demonstrates that the intended fallback stack paints on a narrow viewport; this
does not calibrate fallback metrics. Even if all widths pass,
activation_ready remains false: these are development-only assets and lack
production packaging and fallback parity authorization.
