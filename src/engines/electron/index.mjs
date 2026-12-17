import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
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

import {
  electronPlatformName,
  ensureHostElectronBinary,
  findCachedElectronDist,
  resolveElectronBuilder,
} from "../../cache.mjs";
import { preparePlatformIcons } from "../../icons.mjs";
import { assertTargetBuildSupport } from "../../targets.mjs";
import { createElectronMainScript } from "./main-template.mjs";

const IGNORED_ARTIFACT_SUFFIXES = [".blockmap", ".yml", ".yaml"];

function createWorkDir(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function registerSignalCleanup(onSignal) {
  const handler = () => onSignal();
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return () => {
    process.off("SIGINT", handler);
    process.off("SIGTERM", handler);
  };
}

function shouldDisableLinuxSandbox({
  config,
  electronBin,
  environment = process.env,
  spawnSyncFn = spawnSync,
}) {
  if (
    config.linux?.noSandbox ||
    environment.DESKTOP_NO_SANDBOX === "1" ||
    environment.ELECTRON_DISABLE_SANDBOX === "1" ||
    (typeof process.getuid === "function" && process.getuid() === 0)
  ) {
    return true;
  }

  const sandboxHelper = path.join(path.dirname(electronBin), "chrome-sandbox");
  if (!existsSync(sandboxHelper)) {
    return false;
  }

  try {
    const stat = statSync(sandboxHelper);
    const hasSuidRoot = stat.uid === 0 && (stat.mode & 0o4000) !== 0;
    if (hasSuidRoot) {
      return false;
    }
    const probe = spawnSyncFn("unshare", ["-Ur", "true"], { stdio: "ignore" });
    return probe.status !== 0;
  } catch {
    return true;
  }
}

function writeElectronStagingProject({ config, mode, url, workDir }) {
  if (mode === "static") {
    if (!config.staticDir || !existsSync(path.join(config.staticDir, "index.html"))) {
      throw new Error(
        `Static directory is missing index.html: ${config.staticDir}`,
      );
    }
    const resolvedStatic = path.resolve(config.staticDir);
    const resolvedCwd = path.resolve(config.cwd);
    const resolvedOut = path.resolve(config.outDir);
    const isCwdStatic = resolvedStatic === resolvedCwd;
    cpSync(config.staticDir, path.join(workDir, "web-dist"), {
      dereference: true,
      filter(src) {
        const resolvedSrc = path.resolve(src);
        if (
          resolvedSrc === resolvedOut ||
          resolvedSrc.startsWith(`${resolvedOut}${path.sep}`)
        ) {
          return false;
        }
        if (isCwdStatic) {
          const rel = path.relative(resolvedStatic, resolvedSrc);
          const first = rel.split(path.sep)[0];
          if (first === ".git" || first === "node_modules") {
            return false;
          }
        }
        return true;
      },
      recursive: true,
    });
  }

  writeFileSync(
    path.join(workDir, "package.json"),
    `${JSON.stringify(
      {
        author: config.author || "Desktop App",
        description: config.description,
        desktopName: config.appId,
        main: "main.cjs",
        name: config.slug,
        private: true,
        version: config.version,
      },
      null,
      2,
    )}\n`,
  );

  writeFileSync(
    path.join(workDir, "main.cjs"),
    createElectronMainScript({
      ...config,
      mode,
      url,
    }),
  );
}

function collectDeliverableFiles(targetOutDir, producedPaths) {
  const files = [];
  for (const filePath of producedPaths) {
    if (!existsSync(filePath)) {
      continue;
    }
    const lower = filePath.toLowerCase();
    if (IGNORED_ARTIFACT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
      continue;
    }
    files.push(filePath);
  }
  if (files.length > 0) {
    return files;
  }

  if (!existsSync(targetOutDir)) {
    return [];
  }
  for (const entry of readdirSync(targetOutDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (IGNORED_ARTIFACT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
      continue;
    }
    files.push(path.join(targetOutDir, entry.name));
  }
  return files;
}

function findUnpackedDir(targetOutDir) {
  if (!existsSync(targetOutDir)) {
    return undefined;
  }
  for (const entry of readdirSync(targetOutDir, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      !entry.name.startsWith(".") &&
      !entry.name.startsWith("__")
    ) {
      return path.join(targetOutDir, entry.name);
    }
  }
  return undefined;
}

function platformAndArchForElectron(eb, target) {
  const platformMap = {
    linux: eb.Platform.LINUX,
    macos: eb.Platform.MAC,
    windows: eb.Platform.WINDOWS,
  };
  const archMap = {
    arm64: eb.Arch.arm64,
    universal: eb.Arch.universal,
    x64: eb.Arch.x64,
  };
  return {
    arch: archMap[target.arch],
    platform: platformMap[target.os],
  };
}

export async function buildElectron(config, deps = {}) {
  const workDir = createWorkDir("wdp-electron-");
  const detachSignals = registerSignalCleanup(() => {
    rmSync(workDir, { force: true, recursive: true });
    process.exit(130);
  });

  try {
    writeElectronStagingProject({
      config,
      mode: config.sourceMode,
      url: config.url,
      workDir,
    });

    const icons = preparePlatformIcons({
      iconExplicit: config.iconExplicit,
      iconPath: config.iconPath,
      workDir,
    });

    if (
      icons.svgRasterizeFailed &&
      config.targets.some((t) => t.os === "windows" || t.os === "macos")
    ) {
      throw new Error(
        `Cannot rasterize SVG icon "${config.iconPath}" on this host for Windows/macOS. Install rsvg-convert / ImageMagick / Inkscape, or provide a .png icon.`,
      );
    }

    const eb = deps.electronBuilder || resolveElectronBuilder().electronBuilder;
    mkdirSync(config.outDir, { recursive: true });

    const artifacts = [];
    const hasMacSigningEnv = Boolean(
      process.env.CSC_LINK || process.env.CSC_NAME,
    );

    for (const target of config.targets) {
      assertTargetBuildSupport({
        engine: "electron",
        format: target.format,
        hostPlatform: deps.hostPlatform || process.platform,
        target,
      });

      const targetOutDir = path.join(workDir, "eb-out", target.id);
      const { arch, platform } = platformAndArchForElectron(eb, target);
      const cachedDist = findCachedElectronDist({
        arch: target.arch,
        cwd: config.cwd,
        hostArch: deps.hostArch || process.arch,
        hostPlatform: deps.hostPlatform || process.platform,
        targetPlatform: electronPlatformName(target.os),
        version: config.electronVersion,
      });
      const builderConfig = {
        appId: config.appId,
        artifactName: `\${productName}-\${version}-${target.id}.\${ext}`,
        asar: true,
        buildDependenciesFromSource: false,
        directories: { output: targetOutDir },
        ...(cachedDist ? { electronDist: cachedDist } : {}),
        electronVersion: config.electronVersion,
        files: [
          "main.cjs",
          "package.json",
          ...(config.sourceMode === "static" ? ["web-dist/**/*"] : []),
        ],
        linux: {
          category: config.linux.category,
          ...(config.linux.noSandbox ? { executableArgs: ["--no-sandbox"] } : {}),
          syncDesktopName: true,
          ...(icons.linux ? { icon: icons.linux } : {}),
        },
        mac: {
          ...(!hasMacSigningEnv ? { identity: null } : {}),
          ...(icons.macos ? { icon: icons.macos } : {}),
        },
        nodeGypRebuild: false,
        npmRebuild: false,
        productName: config.name,
        win: {
          ...(icons.windows ? { icon: icons.windows } : {}),
        },
      };

      const produced = await eb.build({
        config: builderConfig,
        projectDir: workDir,
        publish: "never",
        targets: platform.createTarget(target.format, arch),
      });

      if (target.format === "dir") {
        const unpacked = findUnpackedDir(targetOutDir);
        if (!unpacked) {
          throw new Error(
            `Expected unpacked output directory for ${target.id}, none found.`,
          );
        }
        const destDir = path.join(
          config.outDir,
          `${config.name}-${config.version}-${target.id}`,
        );
        rmSync(destDir, { force: true, recursive: true });
        cpSync(unpacked, destDir, { recursive: true, verbatimSymlinks: true });
        artifacts.push(destDir);
      } else {
        const files = collectDeliverableFiles(targetOutDir, produced || []);
        for (const srcFile of files) {
          const destFile = path.join(config.outDir, path.basename(srcFile));
          cpSync(srcFile, destFile, { force: true, verbatimSymlinks: true });
          artifacts.push(destFile);
        }
      }
    }

    return artifacts;
  } finally {
    detachSignals();
    rmSync(workDir, { force: true, recursive: true });
  }
}

export async function devElectron(
  config,
  {
    devUrl,
    ensureBinary = ensureHostElectronBinary,
    environment = process.env,
    platform = process.platform,
    spawnProcess = spawn,
    spawnSyncFn = spawnSync,
  } = {},
) {
  const workDir = createWorkDir("wdp-electron-dev-");
  let activeChild = null;
  const detachSignals = registerSignalCleanup(() => {
    if (activeChild && activeChild.exitCode === null) {
      activeChild.kill("SIGTERM");
    } else {
      rmSync(workDir, { force: true, recursive: true });
      process.exit(130);
    }
  });

  try {
    const mode = devUrl ? "url" : config.sourceMode;
    writeElectronStagingProject({
      config,
      mode,
      url: devUrl || config.url,
      workDir,
    });

    const electronBin = await ensureBinary({
      cwd: config.cwd,
      environment,
      platform,
      version: config.electronVersion,
    });

    const env = { ...environment };
    delete env.ELECTRON_RUN_AS_NODE;

    const electronArgs = [workDir];
    if (
      platform === "linux" &&
      shouldDisableLinuxSandbox({
        config,
        electronBin,
        environment: env,
        spawnSyncFn,
      })
    ) {
      electronArgs.push("--no-sandbox");
      env.ELECTRON_DISABLE_SANDBOX = "1";
    }

    await new Promise((resolve, reject) => {
      const child = spawnProcess(electronBin, electronArgs, {
        cwd: config.cwd,
        env,
        stdio: "inherit",
      });
      activeChild = child;
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") {
          resolve();
        } else {
          reject(new Error(`Electron exited with ${signal || code}`));
        }
      });
    });
  } finally {
    detachSignals();
    rmSync(workDir, { force: true, recursive: true });
  }
}