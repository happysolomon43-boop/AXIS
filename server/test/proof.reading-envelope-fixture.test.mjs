import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const probe = `import test from "node:test";
import assert from "node:assert/strict";
import {checkCommonEnvelope} from "./common.mjs";

test("controlled confidence", () => {
  const input = {
    kind: "FACT", polarity: "affirms", explicitness: "stated", aspect: "state_at",
    raw_confidence: 1.000001, evidence: ["E1"],
  };
  assert.deepEqual(checkCommonEnvelope(input), {ok: true});
});
`;

test("controlled confidence refusal, restoration, and cleanup", () => {
  const directory = mkdtempSync(join(tmpdir(), "axis-d56-fixture-"));
  const probePath = join(directory, "probe.test.mjs");
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  const run = () => spawnSync(process.execPath, ["--test", probePath], {cwd: directory, encoding: "utf8", env});
  try {
    copyFileSync(fileURLToPath(new URL("./fixtures/d56-reading-envelope/common.mjs", import.meta.url)), join(directory, "common.mjs"));
    writeFileSync(probePath, probe);

    const failed = run();
    assert.ifError(failed.error);
    assert.equal(failed.signal, null);
    assert.equal(failed.status, 1, failed.stderr || failed.stdout);
    assert.match(failed.stdout, /^(?:not ok 1 - controlled confidence|✖ controlled confidence \([\d.]+ms\))\s*$/m);
    assert.match(failed.stdout, /^\s*\+\s+code: 'CONFIDENCE',?\s*$/m);

    writeFileSync(probePath, probe.replace("1.000001", "1"));
    const restored = run();
    assert.ifError(restored.error);
    assert.equal(restored.signal, null);
    assert.equal(restored.status, 0, restored.stderr || restored.stdout);
    assert.match(restored.stdout, /^(?:ok 1 - controlled confidence|✔ controlled confidence \([\d.]+ms\))\s*$/m);
  } finally {
    rmSync(directory, {recursive: true});
  }
  assert.equal(existsSync(directory), false);
});
