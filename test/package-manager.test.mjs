import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  detectPackageManager,
  resolveScriptCommand,
} from "../src/package-manager.mjs";

function createDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-pm-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("detectPackageManager checks user agent, packageManager field, and lockfile", (t) => {
  const dir = createDir(t);
  assert.equal(
    detectPackageManager(dir, { npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0" }),
    "pnpm",
  );
  assert.equal(
    detectPackageManager(dir, { npm_config_user_agent: "npm/11.0.0 node/v22.0.0" }),
    "npm",
  );

  writeFileSync(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  assert.equal(detectPackageManager(dir, {}), "pnpm");

  const npmDir = createDir(t);
  writeFileSync(
    path.join(npmDir, "package.json"),
    JSON.stringify({ name: "app", packageManager: "npm@11.0.0" }),
  );
  assert.equal(detectPackageManager(npmDir, {}), "npm");
});

test("resolveScriptCommand handles win32 shims and rejects recursive invocation", (t) => {
  const dir = createDir(t);
  assert.deepEqual(
    resolveScriptCommand(
      dir,
      { npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0" },
      "win32",
      "build",
    ),
    { args: ["run", "build"], command: "pnpm.cmd", manager: "pnpm" },
  );

  assert.throws(
    () =>
      resolveScriptCommand(
        dir,
        {
          npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0",
          npm_lifecycle_event: "build:desktop",
        },
        "linux",
        "build:desktop",
      ),
    /recursively invoke itself/,
  );
});