export function sanitizeCrateName(slug) {
  let cleaned = String(slug || "desktop_app")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    cleaned = `app_${cleaned || "desktop"}`;
  }
  return cleaned;
}

export function createCargoToml({ crateName, description, version }) {
  return `[package]
name = ${JSON.stringify(crateName)}
version = ${JSON.stringify(version)}
description = ${JSON.stringify(description)}
edition = "2021"

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
`;
}

export function createBuildRs() {
  return `fn main() {
    tauri_build::build();
}
`;
}

export function createMainRs({
  fullscreen,
  kiosk,
  minHeight,
  minWidth,
  mode,
  title,
  url,
  width,
  height,
}) {
  const webviewExpr =
    mode === "url"
      ? `tauri::WebviewUrl::External(${JSON.stringify(url)}.parse().expect("valid desktop URL"))`
      : `tauri::WebviewUrl::App("index.html".into())`;

  const minSizeCall =
    minWidth && minHeight
      ? `\n                .min_inner_size(${Number(minWidth)}.0, ${Number(minHeight)}.0)`
      : "";
  const fullscreenCall = fullscreen || kiosk ? `\n                .fullscreen(true)` : "";

  return `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let _window = tauri::WebviewWindowBuilder::new(app, "main", ${webviewExpr})
                .title(${JSON.stringify(title)})
                .inner_size(${Number(width)}.0, ${Number(height)}.0)${minSizeCall}${fullscreenCall}
                .center()
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
`;
}

export function createTauriConfig({
  appId,
  bundleTargets,
  devUrl,
  frontendDist,
  icons,
  name,
  version,
}) {
  const config = {
    $schema: "https://schema.tauri.app/config/2",
    app: {
      windows: [],
    },
    build: {
      ...(devUrl ? { devUrl } : {}),
      ...(frontendDist ? { frontendDist } : {}),
    },
    bundle: {
      active: bundleTargets !== "none",
      icon: icons,
      ...(Array.isArray(bundleTargets) ? { targets: bundleTargets } : {}),
    },
    identifier: appId,
    productName: name,
    version,
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}