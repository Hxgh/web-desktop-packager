import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const selfRequire = createRequire(import.meta.url);

export function getCacheRoot(
  environment = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
) {
  if (
    typeof environment.WEB_DESKTOP_CACHE_DIR === "string" &&
    environment.WEB_DESKTOP_CACHE_DIR.trim().length > 0
  ) {
    return path.resolve(environment.WEB_DESKTOP_CACHE_DIR.trim());
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Caches", "web-desktop-packager");
  }
  if (platform === "win32") {
    const localAppData =
      environment.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "web-desktop-packager", "Cache");
  }
  const xdgCache = environment.XDG_CACHE_HOME || path.join(homeDir, ".cache");
  return path.join(xdgCache, "web-desktop-packager");
}

export function getElectronCacheDir(
  environment = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
) {
  return path.join(getCacheRoot(environment, platform, homeDir), "electron");
}

export function getTauriTargetDir(
  environment = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
) {
  return path.join(
    getCacheRoot(environment, platform, homeDir),
    "tauri-target",
  );
}

export function defaultElectronGetCacheDir(
  environment = process.env,
  hostPlatform = process.platform,
  homeDir = os.homedir(),
) {
  if (
    typeof environment.electron_config_cache === "string" &&
    environment.electron_config_cache.trim().length > 0
  ) {
    return path.resolve(environment.electron_config_cache.trim());
  }
  if (hostPlatform === "darwin") {
    return path.join(homeDir, "Library", "Caches", "electron");
  }
  if (hostPlatform === "win32") {
    const localAppData =
      environment.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "electron", "Cache");
  }
  const xdgCache = environment.XDG_CACHE_HOME || path.join(homeDir, ".cache");
  return path.join(xdgCache, "electron");
}

export function electronPlatformName(targetOs) {
  if (targetOs === "macos") return "darwin";
  if (targetOs === "windows") return "win32";
  if (targetOs === "linux") return "linux";
  return targetOs;
}

export function findCachedElectronZip({
  arch,
  environment = process.env,
  homeDir = os.homedir(),
  hostPlatform = process.platform,
  targetPlatform,
  version,
}) {
  if (environment.force_no_cache === "true") {
    return undefined;
  }

  const fileName = `electron-v${version}-${targetPlatform}-${arch}.zip`;
  const roots = [
    getElectronCacheDir(environment, hostPlatform, homeDir),
    defaultElectronGetCacheDir(environment, hostPlatform, homeDir),
  ];

  for (const root of new Set(roots)) {
    if (!existsSync(root)) {
      continue;
    }
    const direct = path.join(root, fileName);
    if (existsSync(direct) && statSync(direct).size > 0) {
      return { dir: root, zipPath: direct };
    }
    let entries = [];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const nested = path.join(root, entry.name, fileName);
      if (existsSync(nested) && statSync(nested).size > 0) {
        return { dir: path.dirname(nested), zipPath: nested };
      }
    }
  }
  return undefined;
}

export function findCachedElectronDist({
  arch,
  cwd,
  environment = process.env,
  homeDir = os.homedir(),
  hostArch = process.arch,
  hostPlatform = process.platform,
  targetPlatform,
  version,
}) {
  if (arch === "universal" || environment.force_no_cache === "true") {
    return undefined;
  }

  const zipHit = findCachedElectronZip({
    arch,
    environment,
    homeDir,
    hostPlatform,
    targetPlatform,
    version,
  });
  if (zipHit) {
    return zipHit.dir;
  }

  if (cwd && targetPlatform === hostPlatform && arch === hostArch) {
    const distDir = path.join(cwd, "node_modules", "electron", "dist");
    const versionFile = path.join(distDir, "version");
    const binFile = path.join(
      distDir,
      getElectronExecutableRelativePath(hostPlatform),
    );
    if (existsSync(versionFile) && existsSync(binFile)) {
      const installedVersion = readFileSync(versionFile, "utf8")
        .replace(/^v/, "")
        .trim();
      if (installedVersion === version) {
        return distDir;
      }
    }
  }

  return undefined;
}

export function resolveElectronBuilder() {
  const ebPkgPath = selfRequire.resolve("electron-builder/package.json");
  const ebRequire = createRequire(ebPkgPath);
  const ablPkgPath = ebRequire.resolve("app-builder-lib/package.json");
  const ablRequire = createRequire(ablPkgPath);
  const ablDir = path.dirname(ablPkgPath);

  return {
    electronBuilder: selfRequire("electron-builder"),
    electronGet: ablRequire("@electron/get"),
    appBuilderElectronGet: ablRequire(
      path.join(ablDir, "out", "util", "electronGet.js"),
    ),
  };
}

export function getElectronExecutableRelativePath(platform = process.platform) {
  switch (platform) {
    case "darwin":
      return path.join("Electron.app", "Contents", "MacOS", "Electron");
    case "win32":
      return "electron.exe";
    case "linux":
      return "electron";
    default:
      throw new Error(`Unsupported host platform for Electron: ${platform}`);
  }
}

export function findInstalledElectronBinary(
  cwd,
  platform = process.platform,
) {
  const pkgJsonPath = path.join(cwd, "node_modules", "electron", "package.json");
  if (!existsSync(pkgJsonPath)) {
    return undefined;
  }
  const electronDir = path.dirname(pkgJsonPath);
  const pathTxt = path.join(electronDir, "path.txt");
  const relativeBin = existsSync(pathTxt)
    ? readFileSync(pathTxt, "utf8").trim()
    : getElectronExecutableRelativePath(platform);
  const candidate = path.join(electronDir, "dist", relativeBin);
  if (!existsSync(candidate)) {
    return undefined;
  }
  let installedVersion;
  try {
    installedVersion = JSON.parse(readFileSync(pkgJsonPath, "utf8")).version;
  } catch {
    installedVersion = undefined;
  }
  return { binaryPath: candidate, version: installedVersion };
}

export async function ensureHostElectronBinary({
  arch = process.arch,
  cwd,
  environment = process.env,
  platform = process.platform,
  version,
}) {
  const installed = findInstalledElectronBinary(cwd, platform);
  if (installed && (!version || installed.version === version)) {
    return installed.binaryPath;
  }

  const cacheDir = getElectronCacheDir(environment, platform);
  const extractDir = path.join(cacheDir, `${version}-${platform}-${arch}`);
  const binaryPath = path.join(
    extractDir,
    getElectronExecutableRelativePath(platform),
  );
  if (existsSync(binaryPath)) {
    return binaryPath;
  }

  mkdirSync(cacheDir, { recursive: true });
  const { appBuilderElectronGet, electronGet } = resolveElectronBuilder();
  const cachedZip = findCachedElectronZip({
    arch,
    environment,
    hostPlatform: platform,
    targetPlatform: platform,
    version,
  });
  const zipPath = cachedZip
    ? cachedZip.zipPath
    : await electronGet.downloadArtifact({
        artifactName: "electron",
        arch,
        platform,
        version,
      });

  try {
    await appBuilderElectronGet.extractArchive(zipPath, extractDir);
  } catch (error) {
    rmSync(extractDir, { force: true, recursive: true });
    throw error;
  }

  if (!existsSync(binaryPath)) {
    throw new Error(
      `Electron binary missing after extraction: ${binaryPath}`,
    );
  }
  return binaryPath;
}