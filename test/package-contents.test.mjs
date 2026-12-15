import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  assert.equal(
    result.status,
    0,
    result.error?.message || result.stderr || result.stdout,
  );
  return result.stdout;
}

test("npm tarball contains only public CLI dist and metadata", () => {
  run(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["build"]);
  const output = run(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["pack", "--dry-run", "--json"],
  );
  const metadata = JSON.parse(output)[0];
  assert.deepEqual(
    metadata.files.map(({ path: filePath }) => filePath).sort(),
    ["LICENSE", "README.md", "dist/cli.mjs", "package.json"],
  );
});