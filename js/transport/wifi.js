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
    this._wsReconnectTimer = null;
    this._wsRetryCount = 0;
    this._httpQueue = Promise.resolve();
  }

  static normalizeHostAndPort(rawHost, fallbackPort = 80) {
    let host = String(rawHost || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    let port = Number(fallbackPort || 80);
    const colonIdx = host.lastIndexOf(':');
    if (colonIdx > 0 && /^\d+$/.test(host.slice(colonIdx + 1))) {
      port = Number(host.slice(colonIdx + 1)) || port;
      host = host.slice(0, colonIdx);
    }
    return { host, httpPort: Math.max(1, Math.min(65535, port)) };
  }

  static resolveAddressSpace(host) {
    const clean = String(host || '')
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (!clean) return null;
    if (clean === 'localhost' || clean === '::1' || /^127\./.test(clean)) {
      return 'loopback';
    }
    if (
      /^10\./.test(clean) ||
      /^192\.168\./.test(clean) ||
      /^169\.254\./.test(clean) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
      /^(fe80:|fc|fd)/i.test(clean) ||
      /\.(local|lan|home|internal)$/i.test(clean) ||
      !clean.includes('.')
    ) {
      return 'local';
    }
    return null;
  }

  static async queryLocalNetworkPermission(addressSpace = 'local') {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unsupported';
    }
    const candidates =
      addressSpace === 'loopback'
        ? ['loopback-network', 'local-network-access', 'local-network']
        : ['local-network', 'local-network-access'];
    for (const name of candidates) {
      try {
        const status = await navigator.permissions.query({ name });
        if (status?.state) return status.state;
      } catch {
        // 浏览器尚未支持该 PermissionDescriptor 名称，尝试下一个
      }
    }
    return 'unsupported';
  }

  static isMixedContentBlocked(host) {
    if (typeof window === 'undefined') return false;
    const isHttps = window.location?.protocol === 'https:';
    if (!isHttps) return false;
    const clean = String(host || '').trim().toLowerCase();
    return clean !== 'localhost' && clean !== '127.0.0.1';
  }

  get targetAddressSpace() {
    return WifiEsp32Transport.resolveAddressSpace(this.host);
  }

  get wsConnected() {
    return Boolean(this.ws && this.ws.readyState === 1);
  }

  get httpBase() {
    return this.httpPort === 80 ? `http://${this.host}` : `http://${this.host}:${this.httpPort}`;
  }

  get wsUrl() {
    return `ws://${this.host}:${this.wsPort}`;
  }

  getDiagnostics() {
    return {
      host: this.host,
      httpPort: this.httpPort,
      wsPort: this.wsPort,
      httpBase: this.httpBase,
      wsUrl: this.wsUrl,
      wsConnected: this.wsConnected,
      targetAddressSpace: this.targetAddressSpace,
      channelMode: this.wsConnected ? 'ws+http' : 'http-only',
    };
  }

  _fetchWithAddressSpace(url, init = {}) {
    const reqInit = { ...init };
    const addrSpace = this.targetAddressSpace;
    if (addrSpace && !reqInit.targetAddressSpace) {
      reqInit.targetAddressSpace = addrSpace;
    }
    return fetch(url, reqInit);
  }

  async connect(options = {}) {
    const parsed = WifiEsp32Transport.normalizeHostAndPort(options.host, options.httpPort || 80);
    const host = parsed.host;
    if (!host) {
      throw new Error('请输入 ESP32 控制板的局域网 IP 或主机名（如 192.168.4.1 或 grblesp.local）');
    }

    if (this.connected) {
      await this.disconnect();
    }

    this.host = host;
    this.httpPort = parsed.httpPort;
    this.wsPort = Math.max(1, Math.min(65535, Number(options.wsPort || 81)));
    this._closing = false;
    this._wsRetryCount = 0;
    this._lineBuffer = '';

    // 1. 主动发起 HTTP /command 探测：在 HTTPS 下携带 targetAddressSpace='local'/'loopback'
    //    可直接触发 Chrome/Edge 的“本地网络访问”权限弹窗并自动豁免局域网 HTTP 混合内容拦截
    let probeResp;
    try {
      probeResp = await this._fetchCommand('?', 15000);
    } catch (err) {
      const perm = await WifiEsp32Transport.queryLocalNetworkPermission(this.targetAddressSpace);
      if (perm === 'denied') {
        throw new Error(
          '浏览器已拒绝“本地网络访问”权限。请在地址栏左侧网站设置中重新开启“本地网络访问”，然后重试连接。'
        );
      }
      if (err?.name === 'AbortError') {
        throw new Error(`连接 ${this.httpBase} 超时（请确认控制板 Wi-Fi 在同一局域网，或已确认浏览器的本地网络权限弹窗）`);
      }
      if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
        throw new Error(
          `HTTPS 下连接 ${this.httpBase} 被拦截或失败：请在浏览器弹窗中允许“本地网络访问”；老版本 Chrome 可在网站设置允许“不安全内容”，Safari / iOS 请改用本地 http:// 服务访问；同时确认板卡可达并支持 CORS。`
        );
      }
      throw new Error(`连接 ${this.httpBase} 失败：${err?.message || '请检查 IP / 端口与局域网连通性'}`);
    }

    if (probeResp) {
      for (const line of probeResp) {
        this.emitLine(line);
      }
    }

    // 2. 尝试打开 WebSocket 实时通道（失败则自动退回纯 HTTP 模式）
    const ws = await this._openWebSocket().catch(() => null);
    const modeLabel = ws ? `HTTP:${this.httpPort} + WS:${this.wsPort}` : `HTTP:${this.httpPort} 轮询`;
    this.emitState(true, `已连接 Wi-Fi ${this.host} (${modeLabel})`);
    return true;
  }

  _scheduleWsReconnect() {
    if (this._closing || !this.connected || this._wsReconnectTimer || this._wsRetryCount >= 3) {
      return;
    }
    const delayMs = 1200 * Math.pow(2, this._wsRetryCount);
    this._wsRetryCount += 1;
    this._wsReconnectTimer = setTimeout(() => {
      this._wsReconnectTimer = null;
      if (!this._closing && this.connected && !this.wsConnected) {
        this._openWebSocket().catch(() => {
          this._scheduleWsReconnect();
        });
      }
    }, delayMs);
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
        this._wsRetryCount = 0;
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
          this._scheduleWsReconnect();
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
      const res = await this._fetchWithAddressSpace(url, { signal: controller.signal });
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
      if (this.wsConnected && (b === 0x3f || b === 0x21 || b === 0x7e || b === 0x18)) {
        try {
          this.ws.send(arr);
          return;
        } catch {
          // 退回 HTTP /command 通道
        }
      }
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
        await this._fetchWithAddressSpace(url);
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
    const res = await this._fetchWithAddressSpace(url);
    if (!res.ok) throw new Error(`读取 SD 卡目录失败 (HTTP ${res.status})`);
    return res.json();
  }

  async createSdDir(dirPath, folderName) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const url = `${this.httpBase}/upload?path=${encodeURIComponent(dirPath)}&action=createdir&filename=${encodeURIComponent(folderName)}&PAGEID=0`;
    const res = await this._fetchWithAddressSpace(url);
    if (!res.ok) throw new Error(`创建文件夹失败 (HTTP ${res.status})`);
    return res.json();
  }

  async deleteSdEntry(dirPath, filename, isDir = false) {
    if (!this.connected) throw new Error('Wi-Fi 未连接');
    const action = isDir ? 'deletedir' : 'delete';
    const url = `${this.httpBase}/upload?path=${encodeURIComponent(dirPath)}&action=${action}&filename=${encodeURIComponent(filename)}&PAGEID=0`;
    const res = await this._fetchWithAddressSpace(url);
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

    const res = await this._fetchWithAddressSpace(`${this.httpBase}/upload`, {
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
    if (this._wsReconnectTimer) {
      clearTimeout(this._wsReconnectTimer);
      this._wsReconnectTimer = null;
    }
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
