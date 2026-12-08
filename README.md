# MakeDie Write — 纯 Web 写字机 & 所见即所得表单控制软件

基于 **Web Serial API**、**Web Bluetooth (BLE)** 与 **Grbl_ESP32 / FluidNC** 协议构建的零构建纯前端写字机工作台，支持 PWA 桌面/手机安装与中/英/日三语切换，可直接部署到 **GitHub Pages (`https://makedieorz.github.io/writer/`)** 或本地静态服务器运行。

## 核心特性

1. **四通道连接（USB 串口 + Wi-Fi + 蓝牙 BLE + 内置模拟器）**
   - **USB 串口（Web Serial API）**：支持 115200 / 250000 / 57600 / 19200 / 9600 波特率，`8N1`，支持 Grbl `128 字节 RX 字符计数流控` 与 `逐条确认 (Sequential Ack)` 双发送模式；同时兼容系统配对后的经典蓝牙 SPP 虚拟串口。
   - **Wi-Fi 扩展（Grbl_ESP32 / ESP3D WebUI）**：支持自定义 HTTP 端口与 WebSocket 实时端口（WS 断线自动重连 + 实时指令直通 + HTTP 自动回退）、AP 热点与 STA 配网工具（`[ESP410]` / `[ESP100]`~`[ESP115]`）、SD 卡文件浏览 / 上传到 `/makedie_task/` / 脱机启动（`[ESP200]` / `[ESP220]` / `/upload`）。
   - **蓝牙 BLE（Web Bluetooth）**：原生支持 Nordic UART (NUS)、HM-10 / ESP32 FFE0、ISSC UART 特征值与 20B–240B MTU 分包流控。
   - **内置虚拟模拟器**：无需连接硬件即可完整测试排版、画布头追踪、点动、巡边、`$$`/`$S` 固件参数读写与日志输出。
2. **中/英/日单线排版、签名 KV 库与 `.gfont` / SVG 导入**
   - **在线汉字笔画中线（Hanzi Medians）+ IndexedDB 本地缓存**：按需拉取 9,500+ 汉字单线书写中心路径，自动缓存到浏览器 IndexedDB。
   - **TTF 笔顺贴合 / 张素骨架化 & `.gfont` 单线字体**：支持离线目录导入 `.gfont` / `.ttf` / `.otf` / `.woff2` / `.svg` / `.json`，并支持 **多签名容器 5 维独立随机偏移**。
   - **三语界面 & 跨系统深色模式 & PWA 安装**：内置简体中文 / English / 日本語三语切换、Win/Mac/iOS/iPadOS/Android 深色模式与触控适配，支持手机/桌面「添加到主屏幕 / 安装应用」。
3. **无障碍（WCAG 2.2 AA）与 AI Agent 自动化接口**
   - 完整键盘焦点指示、跳转主画布链接、`role="tablist"` 方向键切换、集中式 `aria-live` 播报与模态框 `aria-labelledby`。
   - 提供稳定的 `data-testid`、`body.dataset` 实时状态、`window.MakeDieWrite` 自动化控制 API 以及渐进式 WebMCP 工具注册。

## 浏览器与部署说明

### 1. 本地运行
```bash
python3 -m http.server 8765
```
在 Chrome / Edge 访问 `http://localhost:8765` 即可使用 USB 串口、蓝牙 BLE 与局域网 Wi-Fi。

### 2. 部署到 GitHub Pages
仓库已包含 `.github/workflows/pages.yml`：
1. 推送代码到 `MakeDieOrz/writer` 仓库的 `main` 或 `master` 分支。
2. 在 GitHub 仓库 **Settings → Pages → Build and deployment** 中将 Source 设为 **GitHub Actions**。
3. Action 会自动打包 `index.html`、`README.md`、`manifest.webmanifest`、`sw.js`、`css/`、`js/`、`icons/` 并发布到 `https://makedieorz.github.io/writer/`。

> **关于 HTTPS 与局域网 Wi-Fi 模式的说明**：
> GitHub Pages 使用 `https://`，浏览器的混合内容安全策略默认会拦截对局域网明文 `http://<板卡IP>` 和 `ws://<板卡IP>:81` 的请求。如需在 `github.io` 直接连局域网 ESP32 Wi-Fi，请在浏览器站点设置中允许该页面的"不安全内容（Insecure content）"，或使用 `http://localhost`。**USB 串口（Web Serial）与蓝牙 BLE（Web Bluetooth）均可在 `https://makedieorz.github.io/writer/` 下直接使用，不受此限制。**
