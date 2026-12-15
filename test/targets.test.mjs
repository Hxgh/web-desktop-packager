import assert from "node:assert/strict";
import test from "node:test";

import {
  assertTargetBuildSupport,
  normalizeTarget,
  parseTargets,
  resolveFormatForTarget,
  tauriTripleForTarget,
} from "../src/targets.mjs";

test("normalizeTarget resolves current and common aliases", () => {
  assert.deepEqual(normalizeTarget("current", "darwin", "arm64"), {
    arch: "arm64",
    id: "macos-arm64",
    os: "macos",
  });
  assert.deepEqual(normalizeTarget("win-x64"), {
    arch: "x64",
    id: "windows-x64",
    os: "windows",
  });
  assert.deepEqual(normalizeTarget("mac-universal"), {
    arch: "universal",
    id: "macos-universal",
    os: "macos",
  });
  assert.throws(() => normalizeTarget("linux-universal"), /only supported for macOS/);
  assert.throws(() => normalizeTarget("solaris-x64"), /Unsupported target OS/);
});

test("parseTargets supports comma-separated values and deduplicates", () => {
  const targets = parseTargets(["linux-arm64,win-x64", "linux-arm64"]);
  assert.deepEqual(targets, [
    { arch: "arm64", id: "linux-arm64", os: "linux" },
    { arch: "x64", id: "windows-x64", os: "windows" },
  ]);
});

test("resolveFormatForTarget maps default and explicit formats per engine", () => {
  const linux = normalizeTarget("linux-arm64");
  const windows = normalizeTarget("windows-x64");
  const macos = normalizeTarget("macos-arm64");

  assert.equal(resolveFormatForTarget(linux, undefined, "electron"), "AppImage");
  assert.equal(resolveFormatForTarget(linux, "appimage", "electron"), "AppImage");
  assert.equal(resolveFormatForTarget(windows, undefined, "electron"), "nsis");
  assert.equal(resolveFormatForTarget(macos, undefined, "electron"), "dmg");

  assert.equal(resolveFormatForTarget(linux, undefined, "tauri"), "appimage");
  assert.equal(resolveFormatForTarget(windows, "msi", "tauri"), "msi");
  assert.throws(
    () => resolveFormatForTarget(linux, "dmg", "electron"),
    /Unsupported format/,
  );
});

test("assertTargetBuildSupport blocks impossible host-target combinations", () => {
  const macos = normalizeTarget("macos-arm64");
  assert.throws(
    () =>
      assertTargetBuildSupport({
        engine: "electron",
        format: "dmg",
        hostPlatform: "linux",
        target: macos,
      }),
    /requires macOS/,
  );
  assert.doesNotThrow(() =>
    assertTargetBuildSupport({
      engine: "electron",
      format: "zip",
      hostPlatform: "linux",
      target: macos,
    }),
  );
  assert.throws(
    () =>
      assertTargetBuildSupport({
        engine: "tauri",
        format: "appimage",
        hostPlatform: "darwin",
        target: normalizeTarget("linux-arm64"),
      }),
    /cross-OS target/,
  );
});

test("tauriTripleForTarget returns expected Rust target triples", () => {
  assert.equal(
    tauriTripleForTarget(normalizeTarget("macos-arm64")),
    "aarch64-apple-darwin",
  );
  assert.equal(
    tauriTripleForTarget(normalizeTarget("windows-x64")),
    "x86_64-pc-windows-msvc",
  );
  assert.equal(
    tauriTripleForTarget(normalizeTarget("linux-arm64")),
    "aarch64-unknown-linux-gnu",
  );
});