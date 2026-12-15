import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  extractLocalServerUrl,
  runPackager,
  startDevServer,
} from "../src/packager.mjs";

function createDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-orch-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("extractLocalServerUrl strips ANSI codes and normalizes wildcard hosts", () => {
  const viteOutput =
    "  \u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m\u001b[36m/\u001b[39m";
  assert.equal(extractLocalServerUrl(viteOutput), "http://localhost:5173/");
  assert.equal(
    extractLocalServerUrl("Listening on http://0.0.0.0:8080"),
    "http://127.0.0.1:8080",
  );
});

test("runPackager runs build script before static packaging unless --no-build is passed", async (t) => {
  const cwd = createDir(t);
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "sample-web",
      scripts: { build: "vite build" },
    }),
  );

  const calls = [];
  const result = await runPackager({
    arch: "arm64",
    argv: ["build", "--target", "linux-arm64"],
    cwd,
    deps: {
      async buildElectron(config) {
        calls.push(["buildElectron", config.staticDir]);
        return ["/out/Sample-1.0.0-linux-arm64.AppImage"];
      },
      executeCommand(command, args) {
        calls.push(["executeCommand", command, args]);
        mkdirSync(path.join(cwd, "dist"), { recursive: true });
        writeFileSync(path.join(cwd, "dist", "index.html"), "<h1>built</h1>");
      },
    },
    environment: { npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0" },
    platform: "darwin",
  });

  assert.deepEqual(calls, [
    ["executeCommand", "pnpm", ["run", "build"]],
    ["buildElectron", path.join(cwd, "dist")],
  ]);
  assert.equal(result.artifacts.length, 1);

  calls.length = 0;
  await runPackager({
    arch: "arm64",
    argv: ["build", "--no-build", "--target", "linux-arm64"],
    cwd,
    deps: {
      async buildElectron(config) {
        calls.push(["buildElectron", config.staticDir]);
        return ["/out/Sample-1.0.0-linux-arm64.AppImage"];
      },
      executeCommand() {
        throw new Error("should not execute build script");
      },
    },
    environment: { npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0" },
    platform: "darwin",
  });

  assert.deepEqual(calls, [["buildElectron", path.join(cwd, "dist")]]);
});

test("startDevServer stops child cleanly when dev Electron exits or throws", async (t) => {
  const cwd = createDir(t);
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "dev-app",
      scripts: { dev: "vite" },
    }),
  );

  let killedSignal;
  const fakeChild = new EventEmitter();
  fakeChild.stdout = new EventEmitter();
  fakeChild.stderr = new EventEmitter();
  fakeChild.exitCode = null;
  fakeChild.killed = false;
  fakeChild.kill = (sig) => {
    killedSignal = sig;
    fakeChild.killed = true;
    fakeChild.exitCode = 0;
  };

  const serverPromise = startDevServer({
    cwd,
    devScript: "dev",
    environment: { npm_config_user_agent: "pnpm/11.24.0 node/v22.0.0" },
    platform: "darwin",
    spawnProcess(_cmd, _args, options) {
      assert.equal(options.env.BROWSER, "none");
      setImmediate(() => {
        fakeChild.stdout.emit("data", Buffer.from("Local: http://localhost:5173/\n"));
      });
      return fakeChild;
    },
  });

  const server = await serverPromise;
  assert.equal(server.url, "http://localhost:5173/");
  server.stop();
  assert.equal(killedSignal, "SIGTERM");
});

test("runPackager doctor returns environment status without side effects", async (t) => {
  const cwd = createDir(t);
  const res = await runPackager({
    arch: "arm64",
    argv: ["doctor"],
    cwd,
    environment: {},
    platform: "darwin",
  });
  assert.equal(res.command, "doctor");
  assert.equal(res.report.hostTarget, "macos-arm64");
  assert.equal(res.report.electron.builderReady, true);
});