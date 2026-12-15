import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseWorkflow = readFileSync(
  path.join(ROOT_DIR, ".github", "workflows", "release.yml"),
  "utf8",
);
const ciWorkflow = readFileSync(
  path.join(ROOT_DIR, ".github", "workflows", "ci.yml"),
  "utf8",
);

test("CI workflow runs privacy check, tests, build, and E2E verification", () => {
  assert.match(ciWorkflow, /pnpm check:privacy/);
  assert.match(ciWorkflow, /pnpm test/);
  assert.match(ciWorkflow, /pnpm build/);
  assert.match(ciWorkflow, /WDP_E2E:\s*"1"/);
});

test("release workflow publishes idempotently before reconciling GitHub release", () => {
  assert.doesNotMatch(releaseWorkflow, /^\s+publish: pnpm release:publish$/m);
  assert.match(
    releaseWorkflow,
    /if: \$\{\{ steps\.changesets\.outputs\.hasChangesets == 'false' \}\}/,
  );
  assert.match(releaseWorkflow, /npm view "\$NAME@\$VERSION" version/);
  assert.match(
    releaseWorkflow,
    /if \[ "\$PUBLISHED_VERSION" != "\$VERSION" \]; then\s+pnpm release:publish/,
  );
});