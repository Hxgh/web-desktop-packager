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
import { pngToIcoBuffer, generateDefaultPng } from "../src/icons.mjs";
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

test("Tauri templates generate adaptive 1080P, theme background, kiosk, and external link handlers", () => {
  assert.equal(sanitizeCrateName("123-my.app"), "app_123_my_app");

  const cargo = createCargoToml({
    crateName: "sample_app",
    description: "Sample app",
    version: "1.0.0",
  });
  assert.match(cargo, /name = "sample_app"/);
  assert.match(cargo, /tauri = \{ version = "2"/);

  const urlMain = createMainRs({
    backgroundColor: null,
    backgroundExplicit: false,
    darkBackgroundColor: "#141413",
    externalLinks: "browser",
    fullscreen: false,
    height: 1080,
    heightExplicit: false,
    kiosk: false,
    lightBackgroundColor: "#f7f7f5",
    minHeight: 600,
    minHeightExplicit: false,
    minWidth: 1024,
    minWidthExplicit: true,
    mode: "url",
    title: "Sample",
    url: "https://example.com/",
    width: 1920,
    widthExplicit: false,
  });
  assert.match(urlMain, /WebviewUrl::External\("https:\/\/example\.com\/"/);
  assert.match(urlMain, /primary_monitor\(\)/);
  assert.match(urlMain, /work_area\(\)/);
  assert.match(urlMain, /set_background_color/);
  assert.match(urlMain, /on_new_window/);
  assert.match(urlMain, /open_external_url/);
  assert.match(urlMain, /\.min_inner_size\(1024\.0, 600\.0\)/);

  const staticKioskMain = createMainRs({
    backgroundColor: "#0b1220",
    backgroundExplicit: true,
    externalLinks: "ignore",
    fullscreen: false,
    height: 1080,
    kiosk: true,
    minHeight: 600,
    minWidth: 800,
    mode: "static",
    title: "Static",
    width: 1920,
  });
  assert.match(staticKioskMain, /WebviewUrl::App\("index\.html"\.into\(\)\)/);
  assert.match(staticKioskMain, /\.decorations\(false\)/);
  assert.match(staticKioskMain, /\.fullscreen\(true\)/);
  assert.match(staticKioskMain, /tauri\.localhost/);
  assert.match(staticKioskMain, /Some\("localhost"\)/);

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

test("buildTauri isolates shared cache, preserves .ico icons, cleans bundle/lock, and removes temp dir", async (t) => {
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
  const customIco = pngToIcoBuffer(generateDefaultPng(256));
  writeFileSync(path.join(cwd, "custom.ico"), customIco);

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
    argv: [
      "--engine",
      "tauri",
      "--target",
      "macos-arm64",
      "--name",
      "TauriDemo",
      "--icon",
      "custom.ico",
    ],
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
      assert.deepEqual(
        readFileSync(path.join(options.cwd, "icons", "icon.ico")),
        customIco,
      );
      assert.ok(existsSync(path.join(options.cwd, "icons", "32x32.png")));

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
  assert.equal(
    existsSync(path.join(cacheDir, "tauri-target", ".wdp-build.lock")),
    false,
  );
  assert.deepEqual(artifacts, [
    path.join(cwd, "desktop-release", "TauriDemo_1.0.0_aarch64.dmg"),
  ]);
  assert.equal(readFileSync(artifacts[0], "utf8"), "fake-dmg");
  assert.deepEqual(
    readdirSync(cwd).sort(),
    ["custom.ico", "desktop-release", "dist"],
  );
});