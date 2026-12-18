import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DEFAULT_ELECTRON_VERSION } from "../src/config.mjs";
import { generateDefaultPng } from "../src/icons.mjs";
import { runPackager } from "../src/packager.mjs";

function electronZipCacheDir() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", "electron");
  }
  if (process.platform === "win32") {
    return path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "electron",
      "Cache",
    );
  }
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "electron");
}

function findCachedElectronZip(platformName, arch) {
  const root = electronZipCacheDir();
  if (!existsSync(root)) {
    return false;
  }
  const targetFile = `electron-v${DEFAULT_ELECTRON_VERSION}-${platformName}-${arch}.zip`;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && existsSync(path.join(root, entry.name, targetFile))) {
      return true;
    }
  }
  return false;
}

const canRunHostE2E =
  process.env.WDP_E2E === "1" ||
  findCachedElectronZip(process.platform, process.arch);

const canRunLinuxArm64E2E =
  process.env.WDP_E2E === "1" ||
  findCachedElectronZip("linux", "arm64");

function createTempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-e2e-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test(
  "E2E: packages static web app for current host, verifies clean project root, and launches Electron",
  { skip: !canRunHostE2E },
  async (t) => {
    const projectDir = createTempDir(t);
    const cacheDir = createTempDir(t);
    const prevCache = process.env.WEB_DESKTOP_CACHE_DIR;
    process.env.WEB_DESKTOP_CACHE_DIR = cacheDir;
    t.after(() => {
      if (prevCache === undefined) delete process.env.WEB_DESKTOP_CACHE_DIR;
      else process.env.WEB_DESKTOP_CACHE_DIR = prevCache;
    });

    let ready = false;
    const probe = createServer((req, res) => {
      ready ||= req.url === "/ready";
      res.end();
    });
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    t.after(() => probe.close());
    mkdirSync(path.join(projectDir, "dist", "assets"), { recursive: true });
    writeFileSync(
      path.join(projectDir, "package.json"),
      JSON.stringify({
        name: "sandbox-e2e-app",
        version: "0.1.0",
        desktop: {
          name: "SandboxE2E",
          appId: "com.example.sandboxe2e",
          source: "./dist",
          icon: "./icon.png",
        },
      }),
    );
    writeFileSync(
      path.join(projectDir, "dist", "index.html"),
      `<!doctype html><html><body><div id="app">loading</div><script src="/assets/app.js"></script></body></html>`,
    );
    writeFileSync(
      path.join(projectDir, "dist", "assets", "app.js"),
      `document.getElementById("app").textContent = "ready"; new Image().src = "http://127.0.0.1:${probe.address().port}/ready";`,
    );
    writeFileSync(path.join(projectDir, "icon.png"), generateDefaultPng(512));

    const result = await runPackager({
      arch: process.arch,
      argv: ["build", "--engine", "electron", "--format", "dir"],
      cwd: projectDir,
      platform: process.platform,
    });

    assert.equal(result.artifacts.length, 1);
    const unpackedDir = result.artifacts[0];
    assert.ok(existsSync(unpackedDir));

    // Verify project root has zero intermediate files or extra folders.
    assert.deepEqual(
      readdirSync(projectDir).sort(),
      ["desktop-release", "dist", "icon.png", "package.json"],
    );

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (process.platform === "darwin") {
      const appExec = path.join(
        unpackedDir,
        "SandboxE2E.app",
        "Contents",
        "MacOS",
        "SandboxE2E",
      );
      assert.ok(existsSync(appExec), `Missing macOS app binary at ${appExec}`);
      const launch = spawn(appExec, [], {
        stdio: "inherit",
        env: { ...env, DESKTOP_QUIT_AFTER_MS: "4000" },
        timeout: 20000,
      });
      const [status] = await once(launch, "exit");
      assert.equal(status, 0);
      assert.ok(ready, "packaged page did not execute app.js");
    } else if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
      const linuxExec = path.join(unpackedDir, "sandbox-e2e-app");
      assert.ok(existsSync(linuxExec));
      const launch = spawnSync(linuxExec, ["--no-sandbox"], {
        encoding: "utf8",
        env: {
          ...env,
          DESKTOP_GPU: "swiftshader",
          DESKTOP_NO_SANDBOX: "1",
          DESKTOP_QUIT_AFTER_MS: "1500",
          ELECTRON_DISABLE_SANDBOX: "1",
        },
        timeout: 20000,
      });
      assert.equal(launch.status, 0, launch.stderr || launch.stdout);
      assert.match(`${launch.stdout}\n${launch.stderr}`, /DESKTOP_LOAD_FINISHED/);
    }
  },
);

test(
  "E2E: cross-builds Linux ARM64 AppImage in sandbox with zero project side effects",
  { skip: !canRunLinuxArm64E2E || process.platform === "win32" },
  async (t) => {
    const projectDir = createTempDir(t);
    writeFileSync(
      path.join(projectDir, "package.json"),
      JSON.stringify({
        name: "url-e2e-app",
        version: "1.0.0",
      }),
    );
    writeFileSync(path.join(projectDir, "icon.png"), generateDefaultPng(512));

    const result = await runPackager({
      arch: process.arch,
      argv: [
        "build",
        "--engine", "electron", "https://example.com/",
        "--name",
        "UrlE2E",
        "--target",
        "linux-arm64",
        "--gpu",
        "swiftshader",
      ],
      cwd: projectDir,
      platform: process.platform,
    });

    assert.equal(result.artifacts.length, 1);
    const appImagePath = result.artifacts[0];
    assert.ok(appImagePath.endsWith("UrlE2E-1.0.0-linux-arm64.AppImage"));
    assert.ok(statSync(appImagePath).size > 1024 * 1024);
    assert.deepEqual(readdirSync(path.join(projectDir, "desktop-release")), [
      "UrlE2E-1.0.0-linux-arm64.AppImage",
    ]);
    assert.deepEqual(
      readdirSync(projectDir).sort(),
      ["desktop-release", "icon.png", "package.json"],
    );
  },
);

test(
  "E2E: dev mode starts local server, launches Electron against it, and stops server cleanly",
  { skip: !canRunHostE2E || (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) || process.platform === "win32" },
  async (t) => {
    const projectDir = createTempDir(t);
    const cacheDir = createTempDir(t);
    const prevCache = process.env.WEB_DESKTOP_CACHE_DIR;
    const prevQuit = process.env.DESKTOP_QUIT_AFTER_MS;
    process.env.WEB_DESKTOP_CACHE_DIR = cacheDir;
    process.env.DESKTOP_QUIT_AFTER_MS = "1500";
    t.after(() => {
      if (prevCache === undefined) delete process.env.WEB_DESKTOP_CACHE_DIR;
      else process.env.WEB_DESKTOP_CACHE_DIR = prevCache;
      if (prevQuit === undefined) delete process.env.DESKTOP_QUIT_AFTER_MS;
      else process.env.DESKTOP_QUIT_AFTER_MS = prevQuit;
    });

    writeFileSync(
      path.join(projectDir, "server.mjs"),
      `import http from "node:http";
const srv = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end("<h1>dev-ok</h1>");
});
srv.listen(0, "127.0.0.1", () => {
  console.log("Local: http://127.0.0.1:" + srv.address().port + "/");
});
`,
    );
    writeFileSync(
      path.join(projectDir, "package.json"),
      JSON.stringify({
        name: "dev-e2e-app",
        version: "0.1.0",
        scripts: { dev: "node server.mjs" },
      }),
    );

    const result = await runPackager({
      arch: process.arch,
      argv: ["dev", "--engine", "electron", ...(process.platform === "linux" ? ["--no-sandbox", "--gpu", "swiftshader"] : [])],
      cwd: projectDir,
      environment: {
        ...process.env,
        npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0",
        pnpm_config_verify_deps_before_run: "false",
      },
      platform: process.platform,
    });

    assert.equal(result.command, "dev");
    assert.match(result.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.deepEqual(
      readdirSync(projectDir).sort(),
      ["package.json", "server.mjs"],
    );
  },
);
