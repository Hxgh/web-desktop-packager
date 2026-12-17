import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import {
  findInstalledElectronBinary,
  getCacheRoot,
  getElectronCacheDir,
  getTauriTargetDir,
  resolveElectronBuilder,
} from "./cache.mjs";
import {
  applyHtmlMetadata,
  DEFAULT_ELECTRON_VERSION,
  detectDefaultStaticDir,
  resolveDesktopConfig,
} from "./config.mjs";
import { buildElectron, devElectron } from "./engines/electron/index.mjs";
import {
  buildTauri,
  devTauri,
  hasCargoToolchain,
  resolveTauriCli,
} from "./engines/tauri/index.mjs";
import {
  detectPackageManager,
  resolveScriptCommand,
} from "./package-manager.mjs";
import { hostOsFromPlatform } from "./targets.mjs";

const ANSI_PATTERN = /\u001b\[[0-9;]*[a-zA-Z]/g;
const LOCAL_URL_PATTERN =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)(?:\/[^\s]*)?/i;

export function executeCommand(
  command,
  args,
  cwd,
  environment = process.env,
  platform = process.platform,
  spawnCommand = spawnSync,
) {
  const result = spawnCommand(command, args, {
    cwd,
    env: environment,
    shell: platform === "win32",
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with ${result.status}`);
  }
}

export function extractLocalServerUrl(text) {
  const clean = text.replace(ANSI_PATTERN, "");
  const match = LOCAL_URL_PATTERN.exec(clean);
  if (!match) {
    return undefined;
  }
  return match[0]
    .replace("://0.0.0.0:", "://127.0.0.1:")
    .replace("://[::1]:", "://127.0.0.1:");
}

export async function startDevServer({
  cwd,
  devScript,
  devUrl,
  environment = process.env,
  platform = process.platform,
  spawnProcess = spawn,
  timeoutMs = 60000,
}) {
  const cmd = resolveScriptCommand(cwd, environment, platform, devScript);
  const childEnv = {
    ...environment,
    BROWSER: "none",
    ...(cmd.manager === "pnpm" &&
    environment.pnpm_config_verify_deps_before_run === undefined
      ? { pnpm_config_verify_deps_before_run: "false" }
      : {}),
  };
  const child = spawnProcess(cmd.command, cmd.args, {
    cwd,
    detached: platform !== "win32",
    env: childEnv,
    shell: platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stopping = false;
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });

  const killTree = (signal) => {
    if (platform !== "win32" && typeof child.pid === "number") {
      try {
        process.kill(-child.pid, signal);
        return;
      } catch {
        // Process group may already have exited; fall back to child.kill.
      }
    }
    if (platform === "win32" && typeof child.pid === "number") {
      try {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
        });
        return;
      } catch {
        // Fall back to child.kill.
      }
    }
    child.kill(signal);
  };

  const stop = () => {
    stopping = true;
    if (exited || child.exitCode !== null || child.killed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let finished = false;
      let forceTimer;
      let resolveTimer;
      const done = () => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(forceTimer);
        clearTimeout(resolveTimer);
        child.off("exit", done);
        resolve();
      };
      resolveTimer = setTimeout(done, 3500);
      resolveTimer.unref();
      forceTimer = setTimeout(() => {
        if (!exited && child.exitCode === null) {
          killTree("SIGKILL");
        }
      }, 3000);
      forceTimer.unref();
      child.once("exit", done);
      killTree("SIGTERM");
      if (exited || child.exitCode !== null) {
        done();
      }
    });
  };

  try {
    const resolvedUrl = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Timed out waiting for dev server (${devScript}) to report a URL`,
            ),
          );
        }
      }, timeoutMs);
      timer.unref();

      const finish = (err, url) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) {
          reject(err);
        } else {
          resolve(url);
        }
      };

      const onData = (stream, chunk) => {
        if (stopping) {
          return;
        }
        const text = chunk.toString("utf8");
        stream.write(text);
        if (!devUrl) {
          const detected = extractLocalServerUrl(text);
          if (detected) {
            finish(null, detected);
          }
        }
      };

      child.stdout?.on("data", (chunk) => onData(process.stdout, chunk));
      child.stderr?.on("data", (chunk) => onData(process.stderr, chunk));
      child.once("error", (err) => finish(err));
      child.once("exit", (code) => {
        finish(
          new Error(
            `Dev server "${devScript}" exited prematurely with code ${code ?? "null"}`,
          ),
        );
      });

      if (devUrl) {
        const poll = async () => {
          while (!settled) {
            try {
              const res = await fetch(devUrl);
              if (res.ok || res.status < 500) {
                finish(null, devUrl);
                return;
              }
            } catch {
              // Server not ready yet.
            }
            await new Promise((r) => setTimeout(r, 250));
          }
        };
        void poll();
      }
    });

    return { stop, url: resolvedUrl };
  } catch (error) {
    await stop();
    throw error;
  }
}

export function runDoctor({
  arch = process.arch,
  cwd,
  environment = process.env,
  platform = process.platform,
}) {
  let electronBuilderReady = false;
  try {
    resolveElectronBuilder();
    electronBuilderReady = true;
  } catch {
    electronBuilderReady = false;
  }

  const installedElectron = findInstalledElectronBinary(cwd, platform);
  const cargoReady = hasCargoToolchain();
  const tauriCli = resolveTauriCli(cwd);

  return {
    cacheRoot: getCacheRoot(environment, platform),
    electron: {
      builderReady: electronBuilderReady,
      cacheDir: getElectronCacheDir(environment, platform),
      defaultVersion: DEFAULT_ELECTRON_VERSION,
      projectBinary: installedElectron?.binaryPath || null,
    },
    hostTarget: `${hostOsFromPlatform(platform)}-${arch}`,
    nodeVersion: process.versions.node,
    packageManager: detectPackageManager(cwd, environment),
    tauri: {
      cargoReady,
      cli: tauriCli
        ? `${tauriCli.command} ${tauriCli.argsPrefix.join(" ")}`.trim()
        : null,
      targetCacheDir: getTauriTargetDir(environment, platform),
    },
  };
}

export async function runPackager({
  arch = process.arch,
  argv,
  cwd,
  deps = {},
  environment = process.env,
  platform = process.platform,
}) {
  let config = resolveDesktopConfig({
    argv,
    cwd,
    hostArch: arch,
    hostPlatform: platform,
  });

  if (config.help || config.versionFlag) {
    return config;
  }

  if (config.command === "doctor") {
    return {
      command: "doctor",
      report: (deps.runDoctor || runDoctor)({
        arch,
        cwd,
        environment,
        platform,
      }),
    };
  }

  const runCmd = deps.executeCommand || executeCommand;

  if (config.command === "dev") {
    if (config.sourceMode === "url") {
      if (config.engine === "tauri") {
        await (deps.devTauri || devTauri)(config, { devUrl: config.url });
      } else {
        await (deps.devElectron || devElectron)(config, {
          devUrl: config.url,
          environment,
          platform,
        });
      }
      return { command: "dev", engine: config.engine, url: config.url };
    }

    if (config.sourceMode === "dev-auto" && config.hasDevScript) {
      const server = await (deps.startDevServer || startDevServer)({
        cwd,
        devScript: config.devScript,
        devUrl: config.devUrl,
        environment,
        platform,
      });
      try {
        if (config.engine === "tauri") {
          await (deps.devTauri || devTauri)(config, { devUrl: server.url });
        } else {
          await (deps.devElectron || devElectron)(config, {
            devUrl: server.url,
            environment,
            platform,
          });
        }
      } finally {
        await server.stop();
      }
      return { command: "dev", engine: config.engine, url: server.url };
    }

    if (
      config.staticDir &&
      existsSync(path.join(config.staticDir, "index.html"))
    ) {
      const staticConfig = { ...config, sourceMode: "static" };
      if (config.engine === "tauri") {
        await (deps.devTauri || devTauri)(staticConfig);
      } else {
        await (deps.devElectron || devElectron)(staticConfig, {
          environment,
          platform,
        });
      }
      return {
        command: "dev",
        engine: config.engine,
        staticDir: config.staticDir,
      };
    }

    throw new Error(
      'No dev script, URL, or static index.html found. Pass a URL (e.g. "web-desktop dev http://localhost:5173") or add a "dev" script in package.json.',
    );
  }

  if (
    config.sourceMode === "static" &&
    !config.skipBuild &&
    config.hasBuildScript
  ) {
    const buildCmd = resolveScriptCommand(
      cwd,
      environment,
      platform,
      config.buildScript,
    );
    runCmd(buildCmd.command, buildCmd.args, cwd, environment, platform);

    const postBuildStaticDir = config.staticDirExplicit
      ? config.staticDir
      : path.resolve(cwd, detectDefaultStaticDir(cwd));
    config = applyHtmlMetadata(config, { staticDir: postBuildStaticDir });
  }

  const artifacts =
    config.engine === "tauri"
      ? await (deps.buildTauri || buildTauri)(config, deps)
      : await (deps.buildElectron || buildElectron)(config, deps);

  return {
    artifacts,
    command: "build",
    engine: config.engine,
    outDir: config.outDir,
    targets: config.targets,
  };
}