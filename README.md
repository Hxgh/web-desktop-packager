# web-desktop-packager

将任意 Web 地址或静态构建产物零侵入打包为桌面应用（支持 **Electron** 与 **Tauri**），不改动业务源码，只在输出目录生成最终桌面安装包，所有临时工程均在系统临时目录构建并在完成后自动清理。

## 核心特点

- **极简接入**：既可零配置一条命令直接打包，也可在 `package.json` 写入最少字段。
- **双模式数据源**：支持 **URL 模式**（在线地址 / 内网系统）和 **Static 模式**（本地 `dist` / `build` / `out` 离线内置，带本地 HTTP 服务与 SPA 路由回退）。
- **双引擎可选**：默认使用内置 **Electron** 引擎（开箱即用）；传入 `--engine tauri` 可切换 **Tauri 2** 引擎。
- **零副作用**：不在业务目录生成 `electron/`、`src-tauri/` 或构建中间文件，最终只输出到 `desktop-release/`。
- **缓存复用**：Electron 二进制与 Tauri `CARGO_TARGET_DIR` 保存在系统全局缓存目录，避免每次重复下载或全量重编译。

## 环境要求

- Node.js `>= 22`（使用 `pnpm` 或 `npm`）
- Electron 引擎：随包可用，首次打包目标平台时按需下载并缓存对应 Electron 运行时
- Tauri 引擎（可选）：本机需安装 [Rust / Cargo](https://rustup.rs) 与 Tauri CLI（`@tauri-apps/cli` 或 `cargo install tauri-cli`）

## 安装

```bash
pnpm add -D web-desktop-packager
# 或不安装直接试用：
npx web-desktop-packager https://example.com
```

---

## 两种使用方式（推荐按场景选用）

### 方式一：纯命令参数（零侵入、不改配置）

适合临时打包网站、静态目录，或只需要切换少量参数的项目，完全无需改动 `package.json` 的配置结构：

```bash
# 1. 直接把任意网页打成当前系统的桌面应用
npx web-desktop-packager https://example.com --name MyApp

# 2. 在已有 Vite / React / Vue / Next(export) 项目根目录直接打包静态产物
npx web-desktop-packager --static

# 3. 指定目标平台或引擎
npx web-desktop-packager --static --target linux-arm64
npx web-desktop-packager --static --engine tauri
```

也可只在 `package.json` 加一行 `scripts`：

```json
{
  "scripts": {
    "dev:desktop": "web-desktop dev",
    "build:desktop": "web-desktop build --url https://example.com --target linux-arm64"
  }
}
```

### 方式二：`package.json` 的 `"desktop"` 字段 + 极简命令（推荐工程长期使用）

当项目需要固定应用名、`appId`、图标、窗口尺寸或 Linux GPU 选项时，在 `package.json` 增加 `"desktop"` 字段，`scripts` 保持最简：

```json
{
  "name": "my-web-app",
  "version": "1.0.0",
  "scripts": {
    "dev:desktop": "web-desktop dev",
    "build:desktop": "web-desktop build"
  },
  "desktop": {
    "name": "My Web App",
    "appId": "com.example.mywebapp",
    "source": "./dist",
    "icon": "./public/icon.png",
    "engine": "electron",
    "window": {
      "width": 1280,
      "height": 800,
      "minWidth": 960,
      "minHeight": 640
    }
  }
}
```

**命令行参数始终覆盖 `"desktop"` 字段**，因此同一套配置可以随时切换输出：

```bash
pnpm build:desktop
pnpm build:desktop --engine tauri
pnpm build:desktop --target windows-x64
pnpm build:desktop --target linux-arm64 --gpu swiftshader
pnpm build:desktop --url https://staging.example.com
```

> 也支持通过 `--config ./desktop.json` 读取独立 JSON 配置文件，按需选用。

---

## 子命令

| 命令 | 说明 |
|---|---|
| `web-desktop [build] [source]` | 打包桌面应用（默认命令）；`source` 可省略、填 URL 或填静态目录 |
| `web-desktop dev [source]` | 在桌面窗口中启动本地开发服务（自动执行 `dev` 脚本并识别端口）或打开指定 URL |
| `web-desktop doctor` | 检查本机 Node、缓存路径、Electron 与 Tauri 工具链就绪情况 |

命令提供两个等价入口：`web-desktop-packager` 与简短别名 `web-desktop`。

## 数据源与默认推断规则

1. **URL 模式**：传入 `https://...` / `http://...`（或 `--url` / `desktop.source`），桌面壳直接加载远程页面。运行时可通过环境变量 `DESKTOP_URL` 临时覆盖地址。
2. **Static 模式**：传入目录或存在 `dist/`、`build/`、`out/`（或 `package.json` 含 `scripts.build`）时，默认先执行项目构建脚本（可加 `--no-build` 跳过），再将静态产物内置进桌面应用，通过 `127.0.0.1` 本地静态服务加载（同源稳定端口，保证 `localStorage` / `IndexedDB` / `history` 路由与绝对资源路径正常工作；传入 `--no-spa` 可关闭 SPA 回退）。
3. **图标自动发现**：未传 `--icon` 时自动尝试识别 `icon.png`、`public/icon.png`、`assets/icon.png` 等常见位置，并本地自动转换为目标平台所需的 `.ico` / `.icns` / `.png`。

## 目标平台与格式（`--target` / `--format`）

| `--target` | 说明 | Electron 默认格式 | Tauri 默认格式 |
|---|---|---|---|
| `current`（默认） | 当前宿主机系统与架构 | 按宿主机自动匹配 | 按宿主机自动匹配 |
| `linux-arm64` / `linux-x64` | Linux 应用 | `AppImage`（可选 `deb`、`tar.gz`、`dir`） | `appimage`（可选 `deb`、`rpm`、`dir`） |
| `windows-x64` / `windows-arm64` | Windows 安装包（支持别名 `win-x64`） | `nsis`（可选 `portable`、`zip`、`dir`） | `nsis`（可选 `msi`、`dir`） |
| `macos-arm64` / `macos-x64` / `macos-universal` | macOS 应用（支持别名 `mac-arm64`） | `dmg`（可选 `zip`、`dir`） | `dmg`（可选 `app`、`dir`） |

> 说明：macOS `.dmg` 需在 macOS 环境生成（受系统 `hdiutil` 限制）；Tauri 跨系统目标需在对应操作系统或 CI 矩阵中构建。

## 完整配置与 CLI 参数

| CLI 参数 | `desktop` 字段 | 默认值 | 说明 |
|---|---|---|---|
| `--engine` | `engine` | `electron` | 运行引擎：`electron` 或 `tauri` |
| `--target` | `target` / `targets` | `current` | 目标平台，支持逗号分隔或多次传入 |
| `--format` | `format` | 随目标平台 | 输出格式覆盖 |
| `--source` / `--url` / `--static-dir` | `source` | 自动推断 | URL 地址或静态目录 |
| `--name` | `name` | 由 `package.json` 生成 | 应用显示名称 |
| `--app-id` | `appId` | `com.desktop.<name>` | 应用唯一标识 |
| `--app-version` | `version` | `package.json` 或 `1.0.0` | 应用版本号 |
| `--icon` | `icon` | 自动探测 | `.png` / `.ico` / `.icns` / `.svg` |
| `--out-dir` | `outDir` | `desktop-release` | 最终产物输出目录 |
| `--build-script` | `buildScript` | `build` | Static 模式打包前执行的脚本名 |
| `--dev-script` | `devScript` | `dev` | `dev` 命令启动的开发脚本名 |
| `--dev-url` | `devUrl` | 自动探测 | 显式指定等待的开发服务器地址 |
| `--no-build` | `build: false` | `false` | 跳过构建脚本，直接打包现有静态目录 |
| `--no-spa` | `spa: false` | `true` | 关闭 Static 模式 SPA `index.html` 回退 |
| `--port` | `port` | 按 `appId` 稳定分配 | Static 模式内置本地服务首选端口 |
| `--width` / `--height` | `window.width` / `height` | `1280` / `800` | 初始窗口尺寸 |
| `--min-width` / `--min-height` | `window.minWidth` / `minHeight` | 无 | 最小窗口尺寸 |
| `--title` | `window.title` | 同 `name` | 窗口标题 |
| `--background` | `window.backgroundColor` | `#ffffff` | 窗口背景色 |
| `--fullscreen` / `--kiosk` | `window.fullscreen` / `kiosk` | `false` | 全屏或 Kiosk 模式 |
| `--show-menu` | `window.showMenu` | `false` | 在 Linux/Windows 保留默认菜单栏 |
| `--no-sandbox` | `linux.noSandbox` | `false` | Linux 下传入 `--no-sandbox`（或运行时设 `DESKTOP_NO_SANDBOX=1`） |
| `--gpu` | `linux.gpu` | `auto` | Linux 渲染模式：`auto`、`swiftshader`、`disable`（运行时可设 `DESKTOP_GPU`） |
| `--allow-insecure-https` | `allowInsecureHttps` | `false` | URL 模式信任目标同源的自签名 HTTPS 证书 |
| `--external-links` | `externalLinks` | `browser` | 跨域 `window.open` 处理：`browser` / `window` / `ignore` |
| `--electron-version` | `electronVersion` | `45.7.0` | 指定 Electron 版本 |

## 缓存目录与清理保证

- **零项目残留**：临时工程均在系统临时目录创建，打包成功、失败或 `SIGINT`/`SIGTERM` 中断时均会清理。
- **全局缓存路径**（可通过 `WEB_DESKTOP_CACHE_DIR` 环境变量覆盖）：
  - macOS：`~/Library/Caches/web-desktop-packager`
  - Linux：`${XDG_CACHE_HOME:-~/.cache}/web-desktop-packager`
  - Windows：`%LOCALAPPDATA%\web-desktop-packager\Cache`

## 许可证

MIT