import { BaseTransport } from './base.js';

/**
 * Grbl_ESP32 / ESP3D WebUI Wi-Fi 传输实现。
 * - HTTP 命令接口: GET http://<host>:<httpPort>/command?commandText=<cmd>&PAGEID=0
 * - WebSocket 实时通道: ws://<host>:<wsPort> (默认 81)
 * - SD 卡文件管理: GET/POST http://<host>:<httpPort>/upload
 */
export class WifiEsp32Transport extends BaseTransport {
  constructor() {
    super('wifi', 'Wi-Fi (Grbl_ESP32)');
    this.host = '';
    this.httpPort = 80;
    this.wsPort = 81;
    this.ws = null;
    this._lineBuffer = '';
    this._closing = false;
    this._httpQueue = Promise.resolve();
  }

  static isMixedContentBlocked(host) {
    if (typeof window === 'undefined') return false;
    const isHttps = window.location?.protocol === 'https:';
    if (!isHttps) return false;
    const clean = String(host || '').trim().toLowerCase();
    return clean !== 'localhost' && clean !== '127.0.0.1';
  }

  get httpBase() {
    return `http://${this.host}:${this.httpPort}`;
  }

  get wsUrl() {
    return `ws://${this.host}:${this.wsPort}`;
  }

  async connect(options = {}) {
    const host = String(options.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!host) {
      throw new Error('请输入 ESP32 控制板的局域网 IP 地址');
    }
    if (WifiEsp32Transport.isMixedContentBlocked(host)) {
      throw new Error(
        '当前页面运行在 HTTPS 下，浏览器默认会拦截局域网明文 HTTP/WS 请求。请在浏览器站点设置中允许“不安全内容”，或改用本地 http://localhost 运行，或优先使用 USB 串口。'
      );
    }

    if (this.connected) {
      await this.disconnect();
    }

    this.host = host;
    this.httpPort = Number(options.httpPort || 80);
    this.wsPort = Number(options.wsPort || 81);
    this._closing = false;
    this._lineBuffer = '';

    // 1. 尝试探测 HTTP /command 端点
    const probeResp = await this._fetchCommand('?', 3500);
    if (probeResp) {
      for (const line of probeResp) {
        this.emitLine(line);
      }
    }

    // 2. 尝试打开 WebSocket 81 端口（若失败仍可通过 HTTP 轮询使用）
    await this._openWebSocket().catch(() => null);

    this.emitState(true, `已连接 Wi-Fi ${this.host}`);
    return true;
  }

  async _openWebSocket() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('WebSocket 连接超时'));
        }
      }, 2500);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        resolve(ws);
      };

      ws.onmessage = async (event) => {
        let text = '';
        if (typeof event.data === 'string') {
          text = event.data;
        } else if (event.data instanceof Blob) {
          text = await event.data.text();
        } else if (event.data instanceof ArrayBuffer) {
          text = new TextDecoder().decode(event.data);
        }
        if (text) this._consumeWsText(text);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('WebSocket 连接失败'));
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
      };
    });
  }

  _consumeWsText(chunk) {
    this._lineBuffer += chunk;
    const parts = this._lineBuffer.split(/\r\n|\n|\r/);
    this._lineBuffer = parts.pop() ?? '';
    for (const raw of parts) {
      const line = raw.trim();
      if (line) this.emitLine(line);
    }
  }

  async _fetchCommand(cmdText, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `${this.httpBase}/command?commandText=${encodeURIComponent(cmdText)}&PAGEID=0`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const text = await res.text();
      return text
        .split(/\r\n|\n|\r/)
        .map((s) => s.trim())
        .filter(Boolean);
    } finally {
      clearTimeout(timer);
    }
  }

  async writeLine(line) {
    const clean = String(line ?? '').replace(/[\r\n]+/g, '');
    if (!clean) return;
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    this.emitTx(clean);

    const job = this._httpQueue.then(async () => {
      const lines = await this._fetchCommand(clean, 6000);
      let sawTerminator = false;
      for (const l of lines) {
        this.emitLine(l);
        const low = l.toLowerCase();
        if (low === 'ok' || low.startsWith('error:') || low.startsWith('alarm:')) {
          sawTerminator = true;
        }
      }
      // 某些 ESP3D HTTP 响应仅返回结果正文或空串而不附带 'ok'
      if (!sawTerminator && !clean.startsWith('[ESP')) {
        this.emitLine('ok');
      } else if (!sawTerminator && clean.startsWith('[ESP')) {
        this.emitLine('ok');
      }
    });
    this._httpQueue = job.catch(() => {});
    return job;
  }

  async writeRaw(bytes) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (arr.length === 1) {
      const b = arr[0];
      if (b === 0x3f) {
        // '?' 实时状态查询
        const lines = await this._fetchCommand('?', 2000).catch(() => []);
        for (const l of lines) this.emitLine(l);
        return;
      }
      if (b === 0x21) {
        await this._fetchCommand('!', 2000);
        return;
      }
      if (b === 0x7e) {
        await this._fetchCommand('~', 2000);
        return;
      }
      if (b === 0x18) {
        // ESP3D 软复位约定传 %18
        const url = `${this.httpBase}/command?commandText=%18&PAGEID=0`;
        await fetch(url);
        return;
      }
    }
    const text = new TextDecoder().decode(arr).trim();
    if (text) {
      await this.writeLine(text);
    }
  }

  // ---- SD 卡 HTTP 接口 (兼容 Grbl_ESP32 / ESP3D WebUI) ----

  async listSdFiles(dirPath = '/') {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const url = `${this.httpBase}/upload?path=${encodeURIComponent(dirPath)}&PAGEID=0`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`读取 SD 卡目录失败 (HTTP ${res.status})`);
    return res.json();
  }

  async createSdDir(dirPath, folderName) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const url = `${this.httpBase}/upload?path=${encodeURIComponent(dirPath)}&action=createdir&filename=${encodeURIComponent(folderName)}&PAGEID=0`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`创建文件夹失败 (HTTP ${res.status})`);
    return res.json();
  }

  async deleteSdEntry(dirPath, filename, isDir = false) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const action = isDir ? 'deletedir' : 'delete';
    const url = `${this.httpBase}/upload?path=${encodeURIComponent(dirPath)}&action=${action}&filename=${encodeURIComponent(filename)}&PAGEID=0`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`删除失败 (HTTP ${res.status})`);
    return res.json();
  }

  async uploadSdFile(dirPath, filename, gcodeText) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const cleanDir = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
    const form = new FormData();
    form.append('path', cleanDir);
    const blob = new Blob([gcodeText], { type: 'text/plain' });
    form.append('myfile[]', blob, filename);

    const res = await fetch(`${this.httpBase}/upload`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) throw new Error(`上传 SD 卡失败 (HTTP ${res.status})`);
    return res.json();
  }

  async runSdFile(fullPath) {
    return this.writeLine(`[ESP220]${fullPath}`);
  }

  async disconnect() {
    this._closing = true;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    const wasConnected = this.connected;
    this._closing = false;
    if (wasConnected) {
      this.emitState(false, 'Wi-Fi 已断开');
    } else {
      this.connected = false;
    }
  }
}
