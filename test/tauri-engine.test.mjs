import assert from "node:assert/strict";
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
import { buildTauri } from "../src/engines/tauri/index.mjs";
import {
  createCargoToml,
  createMainRs,
  createTauriConfig,
  sanitizeCrateName,
} from "../src/engines/tauri/template.mjs";

function createDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-tauri-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("Tauri templates generate valid Cargo.toml, main.rs, and tauri.conf.json", () => {
  assert.equal(sanitizeCrateName("123-my.app"), "app_123_my_app");

  const cargo = createCargoToml({
    crateName: "sample_app",
    description: "Sample app",
    version: "1.0.0",
  });
  assert.match(cargo, /name = "sample_app"/);
  assert.match(cargo, /tauri = \{ version = "2"/);

  const urlMain = createMainRs({
    fullscreen: false,
    height: 900,
    kiosk: false,
    minHeight: 720,
    minWidth: 1024,
    mode: "url",
    title: "Sample",
    url: "https://example.com/",
    width: 1440,
  });
  assert.match(urlMain, /WebviewUrl::External\("https:\/\/example\.com\/"/);
  assert.match(urlMain, /\.min_inner_size\(1024\.0, 720\.0\)/);

  const staticMain = createMainRs({
    fullscreen: true,
    height: 800,
    kiosk: false,
    mode: "static",
    title: "Static",
    width: 1280,
  });
  assert.match(staticMain, /WebviewUrl::App\("index\.html"\.into\(\)\)/);
  assert.match(staticMain, /\.fullscreen\(true\)/);

  const conf = JSON.parse(
    createTauriConfig({
      appId: "com.example.sample",
      bundleTargets: ["dmg"],
      frontendDist: "../frontend",
      icons: ["icons/icon.icns"],
      name: "Sample",
      version: "1.0.0",
    }),
  );
  assert.equal(conf.identifier, "com.example.sample");
  assert.deepEqual(conf.bundle.targets, ["dmg"]);
});

test("buildTauri creates temp workspace, uses global cache target dir, extracts bundle, and cleans up", async (t) => {
  const cwd = createDir(t);
  const cacheDir = createDir(t);
  const prevCacheEnv = process.env.WEB_DESKTOP_CACHE_DIR;
  process.env.WEB_DESKTOP_CACHE_DIR = cacheDir;
  t.after(() => {
    if (prevCacheEnv === undefined) {
      delete process.env.WEB_DESKTOP_CACHE_DIR;
    } else {
      process.env.WEB_DESKTOP_CACHE_DIR = prevCacheEnv;
    }
  });

  mkdirSync(path.join(cwd, "dist"), { recursive: true });
  writeFileSync(path.join(cwd, "dist", "index.html"), "<h1>Tauri App</h1>");

  // Seed a stale bundle from another project to verify shared cache isolation.
  const staleDmgDir = path.join(
    cacheDir,
    "tauri-target",
    "aarch64-apple-darwin",
    "release",
    "bundle",
    "dmg",
  );
  mkdirSync(staleDmgDir, { recursive: true });
  writeFileSync(path.join(staleDmgDir, "OtherApp_0.1.0_aarch64.dmg"), "stale");

  const config = resolveDesktopConfig({
    argv: ["--engine", "tauri", "--target", "macos-arm64", "--name", "TauriDemo"],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });

  let tempWorkspace;
  const artifacts = await buildTauri(config, {
    hostPlatform: "darwin",
    runSync(command, args, options) {
      tempWorkspace = path.dirname(options.cwd);
      assert.equal(command, "tauri");
      assert.ok(args.includes("--target"));
      assert.ok(args.includes("aarch64-apple-darwin"));
      assert.equal(
        options.env.CARGO_TARGET_DIR,
        path.join(cacheDir, "tauri-target"),
      );
      assert.ok(existsSync(path.join(options.cwd, "Cargo.toml")));
      assert.ok(existsSync(path.join(options.cwd, "src", "main.rs")));
      assert.ok(existsSync(path.join(tempWorkspace, "frontend", "index.html")));

      const dmgDir = path.join(
        options.env.CARGO_TARGET_DIR,
        "aarch64-apple-darwin",
        "release",
        "bundle",
        "dmg",
      );
      mkdirSync(dmgDir, { recursive: true });
      writeFileSync(path.join(dmgDir, "TauriDemo_1.0.0_aarch64.dmg"), "fake-dmg");
      return { status: 0 };
    },
    spawnSync: () => ({ status: 0 }),
    tauriCli: { argsPrefix: [], command: "tauri" },
  });

  assert.ok(tempWorkspace);
  assert.equal(existsSync(tempWorkspace), false);
  assert.deepEqual(artifacts, [
    path.join(cwd, "desktop-release", "TauriDemo_1.0.0_aarch64.dmg"),
  ]);
  assert.equal(
    readFileSync(artifacts[0], "utf8"),
    "fake-dmg",
  );
  assert.deepEqual(readdirSync(cwd).sort(), ["desktop-release", "dist"]);
});