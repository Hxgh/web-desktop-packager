# web-desktop-packager

让任意 Web 项目或网址**零配置**获得桌面应用交付能力（支持 **Electron** 与 **Tauri**）：不生成 `electron/` 或 `src-tauri/` 目录，不改动业务源码，临时工程全程在系统临时目录构建并自动清理，最终只输出干净的桌面安装包到 `desktop-release/`。

## 30 秒上手

### 1. 已有 Web 项目（推荐：0 行额外配置）

安装依赖并在 `package.json` 加两条脚本即可：

```bash
pnpm add -D web-desktop-packager
```

```json
{
  "scripts": {
    "dev:desktop": "web-desktop dev",
    "build:desktop": "web-desktop"
  }
}
```

```bash
pnpm dev:desktop                    # 自动启动本地开发服务（如 Vite）并用桌面窗口预览
pnpm build:desktop                  # 自动执行 build 并打包当前系统桌面应用
pnpm build:desktop --target linux-arm64
pnpm build:desktop --engine electron  # 需要时显式切换为 Electron
```

### 2. 任意网页直接打包（无需安装，不改任何文件）

```bash
npx web-desktop-packager https://example.com
npx web-desktop-packager https://example.com --target linux-arm64 --name MyApp
```

---

## 内置智能默认（无需手写配置）

工具会自动识别项目已有信息，开箱即用：

- **默认 1080P 自适应**：窗口默认按 **1920×1080** 打开，并在小屏设备上自动按显示器可用工作区逐轴收缩（如 1440×900 笔记本或带任务栏的 1080P 屏幕），内置 `800×600` 最小尺寸限制。
- **自动外观与图标**：从 `index.html` 自动提取有意义的 `<title>`、`<meta name="theme-color">`（支持深/浅色 `media` 查询，缺失时自动跟随系统深浅色防止白屏闪烁）以及 `<link rel="icon">` / `apple-touch-icon` / 常见目录图标，未找到图标时自动生成内置图标并转换为各平台 `.ico` / `.icns` / `.png`。
- **自动标识与命名**：依据 `package.json` 的 `name` 或目标域名自动反推 `appId`（如 `app.example.com` → `com.example.app`）与产物名称。
- **自动识别静态产物**：构建前后自动探测 `dist/`、`dist/client/`、`build/`、`build/client/`、`out/`、`.output/public/`，内建稳定本地端口服务并支持 SPA 路由回退。
- **`dev` 与 `build` 天然解耦**：`web-desktop dev` 会优先启动项目的 `scripts.dev`，即使你在 `"desktop"` 里写了固定打包地址，也不会影响本地开发预览。
- **Linux 兼容自动兜底**：默认 `gpu: auto` 在无可用 `/dev/dri/renderD*` 设备节点时自动启用内置 SwiftShader 软件渲染，root 容器环境下自动附加 `--no-sandbox`。
- **引擎自动选择**：本机同时具备 Rust/Cargo 与 Tauri CLI 时默认使用 Tauri，否则自动使用 Electron。可用 `--engine tauri` 或 `--engine electron` 显式覆盖。

---

## 渐进式配置（仅在需要固定差异化参数时选用）

当团队需要固定某些参数（例如打包远程测试地址、固定特定目标平台、特殊窗口尺寸）时，可直接在脚本传参，或在 `package.json` 中写入精简的 `"desktop"` 字段：

```json
{
  "scripts": {
    "dev:desktop": "web-desktop dev",
    "build:desktop": "web-desktop"
  },
  "desktop": {
    "source": "https://example.com",
    "target": "linux-arm64"
  }
}
```

`"desktop"` 也支持直接简写为字符串（例如 `"desktop": "https://example.com"`），且支持平铺写法（如 `"width": 1440`、`"gpu": "swiftshader"`）。**所有命令行参数永远覆盖 `"desktop"` 字段**，也支持通过 `--config ./desktop.json` 读取独立配置。

---

## 目标平台与引擎

| `--target` | Electron 默认格式 | Tauri 默认格式 |
|---|---|---|
| `current`（默认，当前宿主机） | 按宿主机自动匹配 | 按宿主机自动匹配 |
| `linux-arm64` / `linux-x64` | `AppImage`（可选 `deb`、`tar.gz`、`dir`） | `appimage`（可选 `deb`、`rpm`、`dir`） |
| `windows-x64` / `windows-arm64`（别名 `win-x64`） | `nsis`（可选 `portable`、`zip`、`dir`） | `nsis`（可选 `msi`、`dir`） |
| `macos-arm64` / `macos-x64` / `macos-universal`（别名 `mac-arm64`） | `dmg`（可选 `zip`、`dir`） | `dmg`（可选 `app`、`dir`） |

- **环境要求**：Node.js `>= 22`（`pnpm` 或 `npm`）。Electron 引擎开箱可用；本机安装 [Rust / Cargo](https://rustup.rs) 与 Tauri CLI 后会自动优先使用 Tauri，也可通过 `--engine` 显式选择。可通过 `web-desktop doctor` 一键检查就绪状态。
- **跨平台说明**：macOS `.dmg` 需在 macOS 环境生成（受 `hdiutil` 限制）；Tauri 跨系统目标需在对应系统或 CI 矩阵中构建。

<details>
<summary>完整参数、子命令与环境变量参考</summary>

### 子命令

| 命令 | 说明 |
|---|---|
| `web-desktop [build] [source]` | 打包桌面应用（默认命令）；`source` 可省略、填 URL 或填静态目录 |
| `web-desktop dev [source]` | 优先启动 `scripts.dev` 并预览；传入 URL/目录时直接打开指定来源 |
| `web-desktop doctor` | 检查 Node、缓存目录、Electron 与 Tauri 工具链状态 |

等价命令名：`web-desktop-packager` 与 `web-desktop`。

### CLI 与 `desktop` 字段对照

| CLI 参数 | `desktop` 字段 | 默认值 | 说明 |
|---|---|---|---|
| `--engine` | `engine` | 自动选择 | 有 Tauri 环境时使用 Tauri，否则使用 Electron，可显式覆盖 |
| `--target` | `target` / `targets` | `current` | 目标平台，支持逗号分隔或多次传入 |
| `--format` | `format` | 随目标平台 | 安装包格式 |
| `--source` / `--url` / `--static-dir` / `--static` | `source` | 自动探测 | URL 或静态目录（`--static` 可不带路径自动探测，也可接目录） |
| `--name` | `name` | 由包名或域名生成 | 应用显示名称 |
| `--app-id` | `appId` | 由包名或域名反推 | 应用唯一标识 |
| `--app-version` | `version` | `package.json` 或 `1.0.0` | 应用版本号 |
| `--icon` | `icon` | 自动识别 HTML / 项目图标 | `.png` / `.ico` / `.icns` / `.svg` |
| `--out-dir` | `outDir` | `desktop-release` | 最终产物目录 |
| `--config` | — | 无 | 额外 JSON 配置文件路径 |
| `--build-script` / `--no-build` | `buildScript` / `build` | `build` / `true` | Static 模式前置构建控制 |
| `--dev-script` / `--dev-url` | `devScript` / `devUrl` | `dev` / 自动识别 | `dev` 命令启动与等待的地址 |
| `--no-spa` / `--port` | `spa` / `port` | `true` / 稳定分配 | Static 模式本地服务行为 |
| `--width` / `--height` | `width` / `height` | `1920` / `1080` | 初始窗口尺寸（默认按工作区自适应收缩） |
| `--min-width` / `--min-height` | `minWidth` / `minHeight` | `800` / `600` | 最小窗口尺寸（默认自动限制在工作区与窗口内） |
| `--title` | `title` | HTML `<title>` 或 `name` | 初始窗口标题 |
| `--background` | `backgroundColor` | 自动读取 `theme-color` 或跟随系统深浅色 | 窗口底色 Hex |
| `--fullscreen` / `--kiosk` | `fullscreen` / `kiosk` | `false` | 全屏或 Kiosk 模式 |
| `--show-menu` | `showMenu` | `false` | 在 Linux/Windows 保留默认菜单栏 |
| `--no-sandbox` | `noSandbox` | `false`（root 自动开启） | Linux 追加 `--no-sandbox` |
| `--gpu` | `gpu` | `auto` | Linux 渲染策略：`auto` / `hardware` / `swiftshader` / `disable` |
| `--allow-insecure-https` | `allowInsecureHttps` | `false` | 信任目标同源的自签名 HTTPS 证书（仅 Electron） |
| `--external-links` | `externalLinks` | `browser` | 跨域 `window.open`：`browser` / `window` / `ignore` |
| `--electron-version` | `electronVersion` | 自动探测或内置版本 | 指定 Electron 运行时版本 |

### 运行时环境变量（生成的应用生效）

- `DESKTOP_URL`：启动时临时覆盖应用加载地址
- `DESKTOP_GPU`：在 Linux 下运行时覆盖渲染模式（`auto` / `hardware` / `swiftshader` / `disable`）
- `DESKTOP_NO_SANDBOX=1`：在 Linux 下运行时追加 `--no-sandbox`

### 全局缓存目录

- 可通过 `WEB_DESKTOP_CACHE_DIR` 覆盖：
  - macOS：`~/Library/Caches/web-desktop-packager`
  - Linux：`${XDG_CACHE_HOME:-~/.cache}/web-desktop-packager`
  - Windows：`%LOCALAPPDATA%\web-desktop-packager\Cache`

</details>

## 许可证

MIT