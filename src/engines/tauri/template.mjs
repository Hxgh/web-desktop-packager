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

function hexToRgbaTuple(hex, fallback = [255, 255, 255, 255]) {
  if (typeof hex !== "string") {
    return fallback;
  }
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) {
    return fallback;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}

function colorExpr(rgba) {
  return `tauri::webview::Color(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3]})`;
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
  backgroundColor,
  backgroundExplicit = false,
  darkBackgroundColor = "#0b1220",
  externalLinks = "browser",
  fullscreen = false,
  height = 1080,
  heightExplicit = false,
  kiosk = false,
  lightBackgroundColor = "#ffffff",
  minHeight = 600,
  minHeightExplicit = false,
  minWidth = 800,
  minWidthExplicit = false,
  mode = "static",
  title,
  url,
  width = 1920,
  widthExplicit = false,
}) {
  const webviewExpr =
    mode === "url"
      ? `tauri::WebviewUrl::External(${JSON.stringify(url)}.parse().expect("valid desktop URL"))`
      : `tauri::WebviewUrl::App("index.html".into())`;

  const explicitBg = backgroundColor ? hexToRgbaTuple(backgroundColor) : null;
  const lightBg = hexToRgbaTuple(lightBackgroundColor, [255, 255, 255, 255]);
  const darkBg = hexToRgbaTuple(darkBackgroundColor, [11, 18, 32, 255]);
  const initialBgExpr = colorExpr(explicitBg || lightBg);

  const isFullscreen = Boolean(fullscreen || kiosk);
  const decorationsCall = kiosk ? `\n                .decorations(false)` : "";
  const fullscreenCall = isFullscreen ? `\n                .fullscreen(true)` : "";
  const visibleCall = isFullscreen ? "" : `\n                .visible(false)`;

  let newWindowBlock = "";
  if (externalLinks !== "window") {
    let originCheck;
    if (mode === "url" && url) {
      const parsed = new URL(url);
      const portExpr = parsed.port ? `Some(${Number(parsed.port)})` : "None";
      const explicitDefaultPort =
        parsed.port || (parsed.protocol === "https:" ? "443" : "80");
      originCheck = `let same_origin = target_url.scheme() == ${JSON.stringify(
        parsed.protocol.replace(":", ""),
      )} && target_url.host_str() == Some(${JSON.stringify(
        parsed.hostname,
      )}) && (target_url.port() == ${portExpr} || target_url.port_or_known_default() == Some(${Number(
        explicitDefaultPort,
      )}));`;
    } else {
      originCheck = `let same_origin = (target_url.scheme() == "tauri" && target_url.host_str() == Some("localhost")) || ((target_url.scheme() == "http" || target_url.scheme() == "https") && target_url.host_str() == Some("tauri.localhost"));`;
    }

    const crossOriginAction =
      externalLinks === "browser"
        ? `if target_url.scheme() == "http" || target_url.scheme() == "https" {
                    open_external_url(target_url.as_str());
                }
                tauri::webview::NewWindowResponse::Deny`
        : `tauri::webview::NewWindowResponse::Deny`;

    newWindowBlock = `
                .on_new_window(move |target_url, _features| {
                    ${originCheck}
                    if same_origin || target_url.as_str() == "about:blank" {
                        return tauri::webview::NewWindowResponse::Allow;
                    }
                    ${crossOriginAction}
                })`;
  }

  const openExternalHelper =
    externalLinks === "browser"
      ? `fn open_external_url(url: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn();
    }
}

`
      : "";

  const themeBackgroundBlock =
    backgroundExplicit && explicitBg
      ? ""
      : `
            let resolved_bg = match window.theme() {
                Ok(tauri::Theme::Dark) => ${colorExpr(darkBg)},
                _ => ${colorExpr(lightBg)},
            };
            let _ = window.set_background_color(Some(resolved_bg));`;

  const targetOuterWExpr = widthExplicit
    ? `${Number(width)}.0 + frame_w`
    : `${Number(width)}.0_f64.min(wa_w)`;
  const targetOuterHExpr = heightExplicit
    ? `${Number(height)}.0 + frame_h`
    : `${Number(height)}.0_f64.min(wa_h)`;
  const finalMinWExpr = minWidthExplicit
    ? `${Number(minWidth)}.0`
    : `${Number(minWidth)}.0_f64.min(final_inner_w).min((wa_w - frame_w).max(1.0))`;
  const finalMinHExpr = minHeightExplicit
    ? `${Number(minHeight)}.0`
    : `${Number(minHeight)}.0_f64.min(final_inner_h).min((wa_h - frame_h).max(1.0))`;

  const resizeAndShowBlock = isFullscreen
    ? ""
    : `
            if let Ok(Some(monitor)) = window.primary_monitor() {
                let scale = monitor.scale_factor();
                let wa = monitor.work_area();
                let wa_w = (wa.size.width as f64 / scale).floor().max(1.0);
                let wa_h = (wa.size.height as f64 / scale).floor().max(1.0);
                let wa_x = wa.position.x as f64 / scale;
                let wa_y = wa.position.y as f64 / scale;

                let frame_w = match (window.outer_size(), window.inner_size()) {
                    (Ok(outer), Ok(inner)) if outer.width >= inner.width => {
                        (outer.width - inner.width) as f64 / scale
                    }
                    _ => 0.0,
                };
                let frame_h = match (window.outer_size(), window.inner_size()) {
                    (Ok(outer), Ok(inner)) if outer.height >= inner.height => {
                        (outer.height - inner.height) as f64 / scale
                    }
                    _ => 0.0,
                };

                let target_outer_w = ${targetOuterWExpr};
                let target_outer_h = ${targetOuterHExpr};
                let final_inner_w = (target_outer_w - frame_w).max(1.0);
                let final_inner_h = (target_outer_h - frame_h).max(1.0);
                let final_min_w = ${finalMinWExpr};
                let final_min_h = ${finalMinHExpr};

                let _ = window.set_min_size(Some(tauri::LogicalSize::new(final_min_w, final_min_h)));
                let _ = window.set_size(tauri::LogicalSize::new(final_inner_w, final_inner_h));
                let pos_x = wa_x + ((wa_w - target_outer_w).max(0.0) / 2.0);
                let pos_y = wa_y + ((wa_h - target_outer_h).max(0.0) / 2.0);
                let _ = window.set_position(tauri::LogicalPosition::new(pos_x, pos_y));
            }
            let _ = window.show();`;

  return `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

${openExternalHelper}fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(app, "main", ${webviewExpr})
                .title(${JSON.stringify(title)})
                .inner_size(${Number(width)}.0, ${Number(height)}.0)
                .min_inner_size(${Number(minWidth)}.0, ${Number(minHeight)}.0)
                .background_color(${initialBgExpr})${decorationsCall}${fullscreenCall}${visibleCall}${newWindowBlock}
                .center()
                .build()?;${themeBackgroundBlock}${resizeAndShowBlock}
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