# Grbl_ESP32 Web Writer — 纯 Web 写字机 & 绘图控制软件

基于 **Web Serial API** 与 **Grbl_ESP32 / FluidNC** 协议构建的零构建纯前端控制软件，可直接部署到 **GitHub Pages (`https://*.github.io`)** 或本地静态服务器运行。

## 核心特性

1. **多传输通道（USB 串口优先 + Wi-Fi 扩展 + 内置模拟器）**
   - **USB 串口（Web Serial API）**：支持 115200 / 250000 / 57600 / 19200 / 9600 波特率，`8N1`，支持 Grbl `128 字节 RX 字符计数流控` 与 `逐条确认 (Sequential Ack)` 双发送模式。
   - **Wi-Fi 扩展（Grbl_ESP32 / ESP3D WebUI）**：支持 `ws://<ip>:81` + `http://<ip>/command` 实时控制、SD 卡文件浏览 / 上传 / 脱机启动（`[ESP200]` / `[ESP220]` / `/upload`），以及串口配网工具（`[ESP410]` / `[ESP100]`~`[ESP140]`）。
   - **内置虚拟模拟器**：无需连接硬件即可完整测试排版、画布头追踪、点动、巡边、`$$`/`$S` 固件参数读写与日志输出。
2. **中英文单线排版与 SVG 导入**
   - **在线汉字笔画中线（Hanzi Medians）+ IndexedDB 本地缓存**：按需拉取 9,500+ 汉字单线书写中心路径，自动缓存到浏览器 IndexedDB。
   - **100% 离线系统字体骨架化（Zhang-Suen Thinning）**：无网络或生僻字自动使用系统字体（楷体 / 宋体 / 黑体等）提取单线骨架。
   - **内置 Hershey 单线英文字体 + 标点**：支持 ASCII 与中文常用标点；支持导入自定义单线 JSON 字体与 **SVG 矢量文件**。
   - **纸张模板与排版规则**：A4 / A5 / B5 / A3 / 自定义尺寸、横线笔记纸 / 作文方格纸 / 空白纸、标点避头尾禁则、英文整词换行、多页自动溢出、书写自然微扰（大小/倾角/基线抖动）。
3. **高分屏交互式画布预览**
   - 毫米刻度尺、页边距与格子参考线、空驶虚线路径开关、原点与方向指示、滚轮光标缩放与拖拽平移、路径回放动画与机器实时机头追踪。
4. **完整 Grbl_ESP32 控制与调参**
   - 方向点动（`$J=G21G91`）、抬笔/落笔测试（步进 Z 轴 / 舵机电磁铁 `M3 S...` / 自定义指令）、设当前点为工作原点（`G92 X0 Y0`）、物理巡边（沿内容边界抬笔走框）、暂停（`!`）/ 继续（`~`）/ 急停软复位（`0x18`）+ 解锁（`$X`）+ 归位（`$H`）、`$$` / `$S` 固件参数读取与修改。

## 浏览器与部署说明

### 1. 本地运行
```bash
python3 -m http.server 8765
```
在 Chrome / Edge 桌面版访问 `http://localhost:8765` 即可使用 USB 串口与局域网 Wi-Fi。

### 2. 部署到 GitHub Pages
仓库已包含 `.github/workflows/pages.yml`：
1. 推送代码到 GitHub 仓库的 `main` 或 `master` 分支。
2. 在 GitHub 仓库 **Settings → Pages → Build and deployment** 中将 Source 设为 **GitHub Actions**。
3. Action 会自动打包 `index.html`、`css/`、`js/`（自动跳过本地测试安装包）并发布到 `https://<你的用户名>.github.io/<仓库名>/`。

> **关于 HTTPS 与局域网 Wi-Fi 模式的说明**：
> GitHub Pages 使用 `https://`，浏览器的混合内容安全策略默认会拦截对局域网明文 `http://<板卡IP>` 和 `ws://<板卡IP>:81` 的请求。如需在 `github.io` 直接连局域网 ESP32 Wi-Fi，请在浏览器站点设置中允许该页面的"不安全内容（Insecure content）"，或使用 `http://localhost` / 配置 WSS 反向代理。**USB 串口（Web Serial API）在 `https://*.github.io` 下可直接使用，不受此限制。**

## 通用 Grbl_ESP32 常用固件参数参考

- 步进 Z 轴抬笔方案：连接后默认 `G21`（毫米）+ `G90`（绝对坐标），抬笔 `Z0`，落笔 `Z-1.5` ~ `Z-3.0`。
- 舵机 / 电磁铁方案：在设备预设中切换为 `舵机 / 电磁铁 (M3 S)`，抬笔 `M3 S0`，落笔 `M3 S255`（或对应舵机角度 PWM 值）。
- 默认串口波特率：`115200`。
