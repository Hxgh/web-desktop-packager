import { spawnSync } from "node:child_process";
import {
  cpSync,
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

import { getTauriTargetDir } from "../../cache.mjs";
import {
  generateDefaultPng,
  pngToIcnsBuffer,
  pngToIcoBuffer,
  preparePlatformIcons,
  resizePngBuffer,
} from "../../icons.mjs";
import { assertTargetBuildSupport, tauriTripleForTarget } from "../../targets.mjs";
import {
  createBuildRs,
  createCargoToml,
  createMainRs,
  createTauriConfig,
  sanitizeCrateName,
} from "./template.mjs";

function registerCleanup(cleanup) {
  const onSignal = () => {
    cleanup();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  return () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    cleanup();
  };
}

export function resolveTauriCli(cwd, probeCommand = spawnSync) {
  const binName = process.platform === "win32" ? "tauri.cmd" : "tauri";
  let current = path.resolve(cwd);
  while (true) {
    const candidate = path.join(current, "node_modules", ".bin", binName);
    if (existsSync(candidate)) {
      return { argsPrefix: [], command: candidate };
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  const globalTauri = probeCommand("tauri", ["--version"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: "ignore",
  });
  if (globalTauri.status === 0) {
    return { argsPrefix: [], command: "tauri" };
  }

  const cargoTauri = probeCommand("cargo", ["tauri", "--version"], {
    encoding: "utf8",
    stdio: "ignore",
  });
  if (cargoTauri.status === 0) {
    return { argsPrefix: ["tauri"], command: "cargo" };
  }

  return undefined;
}

export function hasCargoToolchain(probeCommand = spawnSync) {
  const res = probeCommand("cargo", ["--version"], { stdio: "ignore" });
  return res.status === 0;
}

function writeTauriIcons(config, workDir) {
  const iconsDir = path.join(workDir, "src-tauri", "icons");
  mkdirSync(iconsDir, { recursive: true });

  const prepared = config.iconPath
    ? preparePlatformIcons({ iconPath: config.iconPath, workDir })
    : {};

  const pngBytes = prepared.png
    ? undefined
    : generateDefaultPng(512);
  const png32Path = path.join(iconsDir, "32x32.png");
  const png128Path = path.join(iconsDir, "128x128.png");
  const png256Path = path.join(iconsDir, "128x128@2x.png");
  const icoPath = path.join(iconsDir, "icon.ico");
  const icnsPath = path.join(iconsDir, "icon.icns");

  if (prepared.png) {
    const raw = readFileSync(prepared.png);
    writeFileSync(png32Path, resizePngBuffer(raw, 32));
    writeFileSync(png128Path, resizePngBuffer(raw, 128));
    writeFileSync(png256Path, resizePngBuffer(raw, 256));
    cpSync(prepared.windows, icoPath);
    cpSync(prepared.macos, icnsPath);
  } else {
    writeFileSync(png32Path, resizePngBuffer(pngBytes, 32));
    writeFileSync(png128Path, resizePngBuffer(pngBytes, 128));
    writeFileSync(png256Path, resizePngBuffer(pngBytes, 256));
    writeFileSync(icoPath, pngToIcoBuffer(pngBytes));
    writeFileSync(icnsPath, pngToIcnsBuffer(pngBytes));
  }

  return [
    "icons/32x32.png",
    "icons/128x128.png",
    "icons/128x128@2x.png",
    "icons/icon.icns",
    "icons/icon.ico",
  ];
}

function writeTauriWorkspace({ config, devUrl, mode, target, url, workDir }) {
  const tauriDir = path.join(workDir, "src-tauri");
  const srcDir = path.join(tauriDir, "src");
  mkdirSync(srcDir, { recursive: true });

  let frontendDist;
  if (mode === "static") {
    if (!config.staticDir || !existsSync(path.join(config.staticDir, "index.html"))) {
      throw new Error(
        `Static directory is missing index.html: ${config.staticDir}`,
      );
    }
    const frontendDir = path.join(workDir, "frontend");
    cpSync(config.staticDir, frontendDir, {
      dereference: true,
      recursive: true,
    });
    frontendDist = "../frontend";
  } else {
    const emptyFrontend = path.join(workDir, "frontend");
    mkdirSync(emptyFrontend, { recursive: true });
    writeFileSync(path.join(emptyFrontend, "index.html"), "<!doctype html><title>App</title>");
    frontendDist = "../frontend";
  }

  const icons = writeTauriIcons(config, workDir);
  const crateName = sanitizeCrateName(config.slug);

  writeFileSync(
    path.join(tauriDir, "Cargo.toml"),
    createCargoToml({
      crateName,
      description: config.description,
      version: config.version,
    }),
  );
  writeFileSync(path.join(tauriDir, "build.rs"), createBuildRs());
  writeFileSync(
    path.join(srcDir, "main.rs"),
    createMainRs({
      fullscreen: config.fullscreen,
      height: config.window.height,
      kiosk: config.kiosk,
      minHeight: config.window.minHeight,
      minWidth: config.window.minWidth,
      mode,
      title: config.title,
      url,
      width: config.window.width,
    }),
  );
  writeFileSync(
    path.join(tauriDir, "tauri.conf.json"),
    createTauriConfig({
      appId: config.appId,
      bundleTargets:
        target && target.format !== "dir" ? [target.format] : "none",
      devUrl,
      frontendDist,
      icons,
      name: config.name,
      version: config.version,
    }),
  );

  return { crateName, tauriDir };
}

function collectBundleOutputs({ bundleDir, crateName, outDir, target, targetReleaseDir }) {
  const results = [];
  if (target.format === "dir") {
    const binName =
      target.os === "windows" ? `${crateName}.exe` : crateName;
    const binPath = path.join(targetReleaseDir, binName);
    if (!existsSync(binPath)) {
      throw new Error(`Expected Tauri binary not found: ${binPath}`);
    }
    const dest = path.join(outDir, `${target.id}-${binName}`);
    cpSync(binPath, dest);
    results.push(dest);
    return results;
  }

  const formatDirMap = {
    app: "macos",
    appimage: "appimage",
    deb: "deb",
    dmg: "dmg",
    msi: "msi",
    nsis: "nsis",
    rpm: "rpm",
  };
  const sub = formatDirMap[target.format];
  const candidateDir = path.join(bundleDir, sub);
  if (!existsSync(candidateDir)) {
    throw new Error(`Expected Tauri bundle directory missing: ${candidateDir}`);
  }
  for (const entry of readdirSync(candidateDir, { withFileTypes: true })) {
    if (entry.name.startsWith("bundle_") || entry.name.startsWith(".")) {
      continue;
    }
    const src = path.join(candidateDir, entry.name);
    const dest = path.join(outDir, entry.name);
    rmSync(dest, { force: true, recursive: true });
    cpSync(src, dest, { recursive: true });
    results.push(dest);
  }
  return results;
}

export async function buildTauri(config, deps = {}) {
  const probe = deps.spawnSync || spawnSync;
  if (!hasCargoToolchain(probe)) {
    throw new Error(
      "Tauri engine requires Rust & Cargo. Install rustup (https://rustup.rs) and retry.",
    );
  }
  const cli = deps.tauriCli || resolveTauriCli(config.cwd, probe);
  if (!cli) {
    throw new Error(
      'Tauri CLI not found. Install "@tauri-apps/cli" in devDependencies or run "cargo install tauri-cli".',
    );
  }

  const workDir = mkdtempSync(path.join(os.tmpdir(), "wdp-tauri-"));
  const releaseCleanup = registerCleanup(() => {
    rmSync(workDir, { force: true, recursive: true });
  });

  try {
    mkdirSync(config.outDir, { recursive: true });
    const targetCacheDir = getTauriTargetDir();
    mkdirSync(targetCacheDir, { recursive: true });
    const artifacts = [];

    for (const target of config.targets) {
      assertTargetBuildSupport({
        engine: "tauri",
        format: target.format,
        hostPlatform: deps.hostPlatform || process.platform,
        target,
      });

      const { crateName, tauriDir } = writeTauriWorkspace({
        config,
        mode: config.sourceMode,
        target,
        url: config.url,
        workDir,
      });

      const triple = tauriTripleForTarget(target);
      const targetReleaseDir = path.join(targetCacheDir, triple, "release");
      const bundleDir = path.join(targetReleaseDir, "bundle");
      if (target.format !== "dir") {
        rmSync(bundleDir, { force: true, recursive: true });
      }

      const args = [
        ...cli.argsPrefix,
        "build",
        "--ci",
        "--target",
        triple,
        ...(target.format === "dir"
          ? ["--no-bundle"]
          : ["--bundles", target.format]),
      ];

      const run = deps.runSync || spawnSync;
      const res = run(cli.command, args, {
        cwd: tauriDir,
        env: {
          ...process.env,
          CARGO_TARGET_DIR: targetCacheDir,
        },
        shell: process.platform === "win32",
        stdio: "inherit",
      });
      if (res.error) {
        throw res.error;
      }
      if (res.status !== 0) {
        throw new Error(`Tauri build failed with exit code ${res.status}`);
      }

      artifacts.push(
        ...collectBundleOutputs({
          bundleDir,
          crateName,
          outDir: config.outDir,
          target,
          targetReleaseDir,
        }),
      );
    }

    return artifacts;
  } finally {
    releaseCleanup();
  }
}

export async function devTauri(config, { devUrl, spawnSyncFn = spawnSync } = {}) {
  if (!hasCargoToolchain(spawnSyncFn)) {
    throw new Error(
      "Tauri engine requires Rust & Cargo. Install rustup (https://rustup.rs) and retry.",
    );
  }
  const cli = resolveTauriCli(config.cwd, spawnSyncFn);
  if (!cli) {
    throw new Error(
      'Tauri CLI not found. Install "@tauri-apps/cli" in devDependencies or run "cargo install tauri-cli".',
    );
  }

  const workDir = mkdtempSync(path.join(os.tmpdir(), "wdp-tauri-dev-"));
  const releaseCleanup = registerCleanup(() => {
    rmSync(workDir, { force: true, recursive: true });
  });

  try {
    const mode = devUrl ? "url" : config.sourceMode;
    const { tauriDir } = writeTauriWorkspace({
      config,
      devUrl,
      mode,
      url: devUrl || config.url,
      workDir,
    });
    const targetCacheDir = getTauriTargetDir();
    mkdirSync(targetCacheDir, { recursive: true });

    const res = spawnSyncFn(cli.command, [...cli.argsPrefix, "dev"], {
      cwd: tauriDir,
      env: {
        ...process.env,
        CARGO_TARGET_DIR: targetCacheDir,
      },
      shell: process.platform === "win32",
      stdio: "inherit",
    });
    if (res.error) {
      throw res.error;
    }
    if (res.status !== 0) {
      throw new Error(`Tauri dev exited with ${res.status}`);
    }
  } finally {
    releaseCleanup();
  }
}