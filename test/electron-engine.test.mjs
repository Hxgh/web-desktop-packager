import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resolveDesktopConfig } from "../src/config.mjs";
import { buildElectron, devElectron } from "../src/engines/electron/index.mjs";
import { generateDefaultPng } from "../src/icons.mjs";

function createDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-el-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function createFakeElectronBuilder(calls) {
  return {
    Arch: { arm64: 3, universal: 4, x64: 1 },
    Platform: {
      LINUX: { createTarget: (fmt, arch) => ({ arch, fmt, os: "linux" }) },
      MAC: { createTarget: (fmt, arch) => ({ arch, fmt, os: "mac" }) },
      WINDOWS: { createTarget: (fmt, arch) => ({ arch, fmt, os: "win" }) },
    },
    async build(options) {
      calls.push({
        config: options.config,
        filesInStage: readdirSync(options.projectDir).sort(),
        projectDir: options.projectDir,
        targets: options.targets,
      });
      const outDir = options.config.directories.output;
      mkdirSync(outDir, { recursive: true });
      const artifact = path.join(outDir, "Sample-1.0.0-linux-arm64.AppImage");
      writeFileSync(artifact, "fake-appimage");
      writeFileSync(`${artifact}.blockmap`, "blockmap");
      writeFileSync(path.join(outDir, "builder-debug.yml"), "debug");
      return [artifact, `${artifact}.blockmap`];
    },
  };
}

test("buildElectron stages in temp dir, extracts deliverables only, and cleans up temp dir", async (t) => {
  const cwd = createDir(t);
  mkdirSync(path.join(cwd, "dist"), { recursive: true });
  writeFileSync(path.join(cwd, "dist", "index.html"), "<h1>Hello</h1>");
  writeFileSync(path.join(cwd, "icon.png"), generateDefaultPng(512));

  const config = resolveDesktopConfig({
    argv: ["--engine", "electron", "--target", "linux-arm64", "--name", "Sample"],
    cwd,
  });

  const calls = [];
  const artifacts = await buildElectron(config, {
    electronBuilder: createFakeElectronBuilder(calls),
    hostPlatform: "darwin",
  });

  assert.equal(calls.length, 1);
  assert.ok(calls[0].filesInStage.includes("web-dist"));
  assert.ok(calls[0].filesInStage.includes("main.cjs"));
  assert.ok(calls[0].filesInStage.includes(".icons"));
  assert.equal(existsSync(calls[0].projectDir), false);

  assert.deepEqual(artifacts, [
    path.join(cwd, "desktop-release", "Sample-1.0.0-linux-arm64.AppImage"),
  ]);
  assert.deepEqual(readdirSync(path.join(cwd, "desktop-release")), [
    "Sample-1.0.0-linux-arm64.AppImage",
  ]);
  assert.deepEqual(
    readdirSync(cwd).sort(),
    ["desktop-release", "dist", "icon.png"],
  );
});

test("buildElectron cleans up temp workspace even when electron-builder fails", async (t) => {
  const cwd = createDir(t);
  const config = resolveDesktopConfig({
    argv: ["--engine", "electron", "https://example.com", "--target", "linux-x64", "--name", "FailApp"],
    cwd,
  });

  let stagedDir;
  await assert.rejects(
    () =>
      buildElectron(config, {
        electronBuilder: {
          Arch: { arm64: 3, universal: 4, x64: 1 },
          Platform: {
            LINUX: { createTarget: () => ({}) },
            MAC: { createTarget: () => ({}) },
            WINDOWS: { createTarget: () => ({}) },
          },
          async build(options) {
            stagedDir = options.projectDir;
            throw new Error("simulated builder failure");
          },
        },
        hostPlatform: "linux",
      }),
    /simulated builder failure/,
  );

  assert.ok(stagedDir);
  assert.equal(existsSync(stagedDir), false);
});

test("buildElectron filters cwd metadata/output dirs when staticDir equals cwd and sets executableArgs for noSandbox", async (t) => {
  const cwd = createDir(t);
  writeFileSync(path.join(cwd, "index.html"), "<h1>Root Static</h1>");
  mkdirSync(path.join(cwd, "desktop-release"), { recursive: true });
  writeFileSync(path.join(cwd, "desktop-release", "old.AppImage"), "old");
  mkdirSync(path.join(cwd, "node_modules", "pkg"), { recursive: true });
  writeFileSync(path.join(cwd, "node_modules", "pkg", "index.js"), "x");
  mkdirSync(path.join(cwd, ".git"), { recursive: true });
  writeFileSync(path.join(cwd, ".git", "HEAD"), "ref: refs/heads/main\n");

  const config = resolveDesktopConfig({
    argv: ["--engine", "electron", ".", "--target", "linux-arm64", "--name", "RootStatic", "--no-sandbox"],
    cwd,
  });

  let stagedWebDist = [];
  let builderLinuxConfig;
  await buildElectron(config, {
    electronBuilder: {
      Arch: { arm64: 3, universal: 4, x64: 1 },
      Platform: {
        LINUX: { createTarget: () => ({}) },
        MAC: { createTarget: () => ({}) },
        WINDOWS: { createTarget: () => ({}) },
      },
      async build(options) {
        stagedWebDist = readdirSync(path.join(options.projectDir, "web-dist")).sort();
        builderLinuxConfig = options.config.linux;
        const outDir = options.config.directories.output;
        mkdirSync(outDir, { recursive: true });
        const artifact = path.join(outDir, "RootStatic-1.0.0-linux-arm64.AppImage");
        writeFileSync(artifact, "fake-appimage");
        return [artifact];
      },
    },
    hostPlatform: "darwin",
  });

  assert.deepEqual(stagedWebDist, ["index.html"]);
  assert.deepEqual(builderLinuxConfig.executableArgs, ["--no-sandbox"]);
});

test("devElectron appends --no-sandbox on Linux when requested or when unprivileged userns fails", async (t) => {
  const cwd = createDir(t);
  const electronDir = createDir(t);
  const electronBin = path.join(electronDir, "electron");
  writeFileSync(electronBin, "");
  writeFileSync(path.join(electronDir, "chrome-sandbox"), "");
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "linux-dev" }));

  const runMock = async ({ argv, unshareStatus }) => {
    const config = resolveDesktopConfig({ argv, cwd });
    const seen = {};
    await devElectron(config, {
      devUrl: "http://127.0.0.1:8000/",
      ensureBinary: async () => electronBin,
      environment: {},
      platform: "linux",
      spawnProcess(_bin, args, options) {
        seen.args = args;
        seen.env = options.env;
        const child = new EventEmitter();
        child.exitCode = null;
        child.kill = () => {};
        setImmediate(() => {
          child.exitCode = 0;
          child.emit("exit", 0, null);
        });
        return child;
      },
      spawnSyncFn: () => ({ status: unshareStatus }),
    });
    return seen;
  };

  const blocked = await runMock({ argv: ["dev", "--engine", "electron"], unshareStatus: 1 });
  assert.ok(blocked.args.includes("--no-sandbox"));
  assert.equal(blocked.env.ELECTRON_DISABLE_SANDBOX, "1");

  const allowed = await runMock({ argv: ["dev", "--engine", "electron"], unshareStatus: 0 });
  assert.equal(allowed.args.includes("--no-sandbox"), false);
  assert.equal(allowed.env.ELECTRON_DISABLE_SANDBOX, undefined);

  const explicit = await runMock({ argv: ["dev", "--engine", "electron", "--no-sandbox"], unshareStatus: 0 });
  assert.ok(explicit.args.includes("--no-sandbox"));
  assert.equal(explicit.env.ELECTRON_DISABLE_SANDBOX, "1");
});
