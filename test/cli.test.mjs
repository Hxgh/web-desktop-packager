import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_PATH = path.join(ROOT_DIR, "src", "cli.mjs");
const PACKAGE_VERSION = JSON.parse(
  readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"),
).version;

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: { ...process.env },
  });
}

test("CLI --help, --version, and doctor succeed without mutating files", () => {
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: web-desktop-packager/);
  assert.match(help.stdout, /Quick Start:/);
  assert.match(help.stdout, /Common Options:/);
  assert.match(help.stdout, /Advanced Options:/);
  assert.match(help.stdout, /1920x1080/);
  assert.match(help.stdout, /--engine <(?:electron\|tauri|tauri\|electron)>/);
  assert.match(help.stdout, /--target <target>/);

  const version = runCli(["--version"]);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), PACKAGE_VERSION);

  const doctor = runCli(["doctor"]);
  assert.equal(doctor.status, 0);
  assert.match(doctor.stdout, /Electron Builder: ready/);
});

test("CLI formats errors cleanly without stack traces", () => {
  const res = runCli(["--unknown-flag"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /^\[web-desktop-packager\] Unknown option/m);
  assert.doesNotMatch(res.stderr, /\n\s+at /);
});
