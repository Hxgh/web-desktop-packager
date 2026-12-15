const OS_ALIASES = new Map([
  ["linux", "linux"],
  ["win", "windows"],
  ["win32", "windows"],
  ["windows", "windows"],
  ["mac", "macos"],
  ["macos", "macos"],
  ["darwin", "macos"],
]);

const VALID_ARCHES = new Set(["x64", "arm64", "universal"]);

const ELECTRON_FORMATS = new Map([
  [
    "linux",
    new Map([
      ["appimage", "AppImage"],
      ["deb", "deb"],
      ["tar.gz", "tar.gz"],
      ["targz", "tar.gz"],
      ["dir", "dir"],
    ]),
  ],
  [
    "windows",
    new Map([
      ["nsis", "nsis"],
      ["portable", "portable"],
      ["zip", "zip"],
      ["dir", "dir"],
    ]),
  ],
  [
    "macos",
    new Map([
      ["dmg", "dmg"],
      ["zip", "zip"],
      ["dir", "dir"],
    ]),
  ],
]);

const ELECTRON_DEFAULT_FORMAT = new Map([
  ["linux", "AppImage"],
  ["windows", "nsis"],
  ["macos", "dmg"],
]);

const TAURI_FORMATS = new Map([
  [
    "linux",
    new Map([
      ["appimage", "appimage"],
      ["deb", "deb"],
      ["rpm", "rpm"],
      ["dir", "dir"],
    ]),
  ],
  [
    "windows",
    new Map([
      ["nsis", "nsis"],
      ["msi", "msi"],
      ["dir", "dir"],
    ]),
  ],
  [
    "macos",
    new Map([
      ["dmg", "dmg"],
      ["app", "app"],
      ["dir", "dir"],
    ]),
  ],
]);

const TAURI_DEFAULT_FORMAT = new Map([
  ["linux", "appimage"],
  ["windows", "nsis"],
  ["macos", "dmg"],
]);

export function hostOsFromPlatform(platform = process.platform) {
  if (platform === "darwin") {
    return "macos";
  }
  if (platform === "win32") {
    return "windows";
  }
  if (platform === "linux") {
    return "linux";
  }
  throw new Error(`Unsupported host platform: ${platform}`);
}

export function normalizeTarget(
  spec,
  hostPlatform = process.platform,
  hostArch = process.arch,
) {
  if (typeof spec !== "string" || spec.trim().length === 0) {
    throw new Error("Target must be a non-empty string");
  }
  const normalized = spec.trim().toLowerCase();
  if (normalized === "current") {
    const osName = hostOsFromPlatform(hostPlatform);
    if (!VALID_ARCHES.has(hostArch)) {
      throw new Error(`Unsupported host architecture: ${hostArch}`);
    }
    return { arch: hostArch, id: `${osName}-${hostArch}`, os: osName };
  }

  const dashIndex = normalized.lastIndexOf("-");
  if (dashIndex <= 0 || dashIndex === normalized.length - 1) {
    throw new Error(
      `Invalid target "${spec}". Expected <os>-<arch> (e.g. linux-arm64, windows-x64, macos-arm64) or "current"`,
    );
  }

  const rawOs = normalized.slice(0, dashIndex);
  const arch = normalized.slice(dashIndex + 1);
  const osName = OS_ALIASES.get(rawOs);
  if (!osName) {
    throw new Error(`Unsupported target OS in "${spec}"`);
  }
  if (!VALID_ARCHES.has(arch)) {
    throw new Error(`Unsupported target architecture in "${spec}"`);
  }
  if (arch === "universal" && osName !== "macos") {
    throw new Error("universal architecture is only supported for macOS");
  }

  return { arch, id: `${osName}-${arch}`, os: osName };
}

export function parseTargets(
  input,
  hostPlatform = process.platform,
  hostArch = process.arch,
) {
  const rawItems =
    input == null
      ? ["current"]
      : Array.isArray(input)
        ? input.flatMap((item) => String(item).split(","))
        : String(input).split(",");

  const trimmed = rawItems.map((item) => item.trim()).filter(Boolean);
  const list = trimmed.length > 0 ? trimmed : ["current"];

  const seen = new Set();
  const targets = [];
  for (const spec of list) {
    const parsed = normalizeTarget(spec, hostPlatform, hostArch);
    if (!seen.has(parsed.id)) {
      seen.add(parsed.id);
      targets.push(parsed);
    }
  }
  return targets;
}

export function resolveFormatForTarget(target, requestedFormat, engine) {
  const formatsByOs = engine === "tauri" ? TAURI_FORMATS : ELECTRON_FORMATS;
  const defaultByOs =
    engine === "tauri" ? TAURI_DEFAULT_FORMAT : ELECTRON_DEFAULT_FORMAT;

  if (!requestedFormat) {
    return defaultByOs.get(target.os);
  }

  const lookup = formatsByOs.get(target.os);
  const resolved = lookup?.get(String(requestedFormat).trim().toLowerCase());
  if (!resolved) {
    const supported = Array.from(new Set(lookup?.values() || [])).join(", ");
    throw new Error(
      `Unsupported format "${requestedFormat}" for ${engine} on ${target.os}. Supported: ${supported}`,
    );
  }
  return resolved;
}

export function assertTargetBuildSupport({
  engine,
  format,
  hostPlatform = process.platform,
  target,
}) {
  if (engine === "electron") {
    if (
      target.os === "macos" &&
      format === "dmg" &&
      hostPlatform !== "darwin"
    ) {
      throw new Error(
        'Building macOS .dmg requires macOS (hdiutil). Use "--format zip" or "--format dir", or build on a macOS runner.',
      );
    }
    return;
  }

  if (engine === "tauri") {
    const currentOs = hostOsFromPlatform(hostPlatform);
    if (target.os !== currentOs) {
      throw new Error(
        `Tauri engine builds native ${currentOs} targets on this host; cross-OS target "${target.id}" requires running on ${target.os} (e.g. GitHub Actions matrix).`,
      );
    }
  }
}

export function tauriTripleForTarget(target) {
  const table = new Map([
    ["macos-arm64", "aarch64-apple-darwin"],
    ["macos-x64", "x86_64-apple-darwin"],
    ["macos-universal", "universal-apple-darwin"],
    ["windows-x64", "x86_64-pc-windows-msvc"],
    ["windows-arm64", "aarch64-pc-windows-msvc"],
    ["linux-x64", "x86_64-unknown-linux-gnu"],
    ["linux-arm64", "aarch64-unknown-linux-gnu"],
  ]);
  const triple = table.get(target.id);
  if (!triple) {
    throw new Error(`No Tauri target triple mapped for ${target.id}`);
  }
  return triple;
}