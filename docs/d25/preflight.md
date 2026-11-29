# D25 source and verification provenance

Predecessor main: `d12241f4d1def99ef5caf72f500f9be2ffe10836` (D24). D25 is an additive API projection and shared-command integration, not a migration. The existing package scripts, isolated PostgreSQL workflow, 19 migrations and rollback procedure are retained.

Recovered source archives (SHA-256 of the supplied files):

- D05: c20ed70ce1c6b8544b129ee29a5e705746ad3492b93449c41695e96df0b4b5f9 — BC-6(b), BC-9 DV-1–7.
- D06: 1c627119d3fd2bca8d4e12ce90e142a7bd5a809b99ef1caf2e46371bb9c592e3 — BC-9 §§9.2–9.5.
- D07: 01038b968e9884fc2e6fb240ef3c7bd65ee22e855a88d1e6feb7d3e1f03f21a2 — BC-8 §§8.2–8.4.
- D11: defb4b70e926816b35cefa9778fac2e2e3bd8d3b9539cd8f80e3da82c3ea2b60 — BC-9.
- D18: 03e7fa5c93a72d26e7a3dc419cb89590faee35d64559c3b2f68a481c6ae4f0d6 — BC1–6, DV-1–13, including exact status and Check again copy.
- D25: cc12a25f51f3c22fc9c38988c07218af84daf60bf8f2595eb2db57b270e93043 — BC1–5, DV25-0–8, CON-131–133, retained D19/D21/D22/D23/D24 Detail.

See [recovered predecessor Detail excerpts](predecessor-details.md). D23's effective motion/selected-list/retry presentation supersedes the older D18 behavior; D21/D22/D24 govern identity and exact-pair persistence. The ordinary text-only Save/Send presentation remains compatible with D21; the new toolbar admission and local head-durability confirmation use exact document plus lineage. Toolbar-origin dirty metadata notice is consumed without a working-state read; prior Binder-origin admission remains unchanged under the D25 CON-100 amendment.

Pinned predecessor implementation blobs (Git SHA):

- `client/src/styles/tokens.css` — `bfab1c2913c69f0c7c9b087bf458b4a694d129f2`
- `client/src/styles/base.css` — `83ec3076c5e3eb8dae3364acd4c858a1b169132b`
- `client/src/styles/page.css` — `c3e0ddcd88221491c771e463c7720089d5aa0128`
- `client/src/draft/draft.css` — `67c94d7bff92ac2f779a24a17ed99f6a8e78a57b`
- `client/src/draft/autosave.css` — `ce6c1b725f086bf9ef3f5393eb8b12a24c64d7ff`
- `client/src/draft/conflict.css` — `c357b1806c7b82f3f8b0a13a68802921b1efd03b`
- `client/src/styles/binder-sync.css` — `c20108e5817d61b371c4323d99e3364f40b91272`
- `client/src/styles/binder-menu.css` — `9e85e00429be95bfcce05be98861168ce16b1f89`
- `client/src/styles/binder-pullback-check.css` — `29c2eeb8647165eec4eb6844190a6d145f1ab597`
- `client/src/styles/binder-menu-motion.css` — `6e49db4e07c98fbd05fcc70f6e01e8e3e93d91ea`
- `client/src/copy.ts` — `a3d9451cd8e5e201ddeffe30dd592121bd2dbde9`
- `client/src/binder/BookGroup.tsx` — `55c46bfdd190bfeb3ccad6652b40a234bbb73cfa`
- `client/src/shell/Shell.tsx` — `947c1186f0cf78384f9d9e97ff3a081753196d53`
- `client/src/draft/Draft.tsx` — `7a0c63a6044131848e0c82cdae3aaf0dd185abe6`
- `client/src/api/validation.ts` — `75ffd9d3afa29818d81abeef3b2ec30703248c7a`
- `client/src/api/endpoints.ts` — `c70c04f252e12e6ede3a500d1b2294436385e3ee`
- `server/src/corpus/repo.ts` — `1eb0191c4a68d4d3c078b8839bde301eea231f80`

The exact inherited stylesheet import assertions in draft.style.test.tsx and handoff.style.test.tsx were extended to include the required D25 trailing import; earlier order and other assertions remain exact. This is a necessary assertion amendment for AXB-0193 step 8, not a relaxation.

Acceptance results are established by the isolated GitHub Actions run at the tested commit, including the D25 targeted suites, inherited regression suites, migration/rollback, preview smokes and D25 physical-browser evidence. This file alone is not a pass report. No live database or Render operation is authorized by this record.
