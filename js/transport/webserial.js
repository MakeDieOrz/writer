import { BaseTransport } from './base.js';

/**
 * 基于浏览器 Web Serial API 的 USB 串口传输实现。
 * 遵循 Grbl / Grbl_ESP32 串口通信规范：8N1，普通指令以 \n 结尾，实时字节不加换行。
 */
export class WebSerialTransport extends BaseTransport {
  constructor() {
    super('serial', 'USB 串口 (Web Serial)');
    this.port = null;
    this.reader = null;
    this.writer = null;
    this._closing = false;
    this._readLoopPromise = null;
    this._writeQueue = Promise.resolve();
    this._lineBuffer = '';
    this._decoder = new TextDecoder('utf-8', { fatal: false });
    this._encoder = new TextEncoder();
    this._onPortDisconnect = this._handlePortDisconnect.bind(this);
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  async connect(options = {}) {
    if (!WebSerialTransport.isSupported()) {
      throw new Error('当前浏览器不支持 Web Serial API，请使用桌面版 Chrome 或 Edge（需在 https:// 或 localhost 下运行）');
    }
    if (this.connected) {
      await this.disconnect();
    }

    const baudRate = Number(options.baudRate || 115200);
    const port = options.port || (await navigator.serial.requestPort());
    this.port = port;
    this._closing = false;
    this._lineBuffer = '';

    await port.open({
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      bufferSize: 4096,
      flowControl: 'none',
    });

    port.addEventListener('disconnect', this._onPortDisconnect);
    this.writer = port.writable.getWriter();
    this.reader = port.readable.getReader();
    this.emitState(true, `已打开串口 (${baudRate} bps)`);

    let sawBanner = false;
    const onFirstLine = (ev) => {
      if (ev.detail?.text) sawBanner = true;
    };
    this.addEventListener('line', onFirstLine);

    this._readLoopPromise = this._startReadLoop();

    // Grbl 串口唤醒握手（参考 ChiXieSerial: b"\r\n\r\n"）
    try {
      await this.writeRaw(new Uint8Array([0x0d, 0x0a, 0x0d, 0x0a]));
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (!sawBanner && this.connected) {
        await this.writeRaw(new Uint8Array([0x3f])); // '?'
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      this.removeEventListener('line', onFirstLine);
    }

    return true;
  }

  async _startReadLoop() {
    try {
      while (this.port && this.reader && !this._closing) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length > 0) {
          const text = this._decoder.decode(value, { stream: true });
          this._consumeText(text);
        }
      }
      const tail = this._decoder.decode();
      if (tail) this._consumeText(tail);
      if (this._lineBuffer.trim()) {
        this.emitLine(this._lineBuffer.trim());
      }
    } catch (err) {
      if (!this._closing) {
        this.emitError(err);
      }
    } finally {
      this._lineBuffer = '';
      if (this.reader) {
        try {
          this.reader.releaseLock();
        } catch {
          // ignore
        }
        this.reader = null;
      }
    }
  }

  _consumeText(chunk) {
    this._lineBuffer += chunk;
    const parts = this._lineBuffer.split(/\r\n|\n|\r/);
    this._lineBuffer = parts.pop() ?? '';
    for (const raw of parts) {
      const line = raw.trim();
      if (line.length > 0) {
        this.emitLine(line);
      }
    }
  }

  _handlePortDisconnect() {
    if (!this._closing) {
      this.emitError('USB 串口设备已物理断开');
      this.disconnect().catch(() => {});
    }
  }

  async writeLine(line) {
    const clean = String(line ?? '').replace(/[\r\n]+/g, '');
    if (!clean) return;
    this.emitTx(clean);
    return this._enqueueWrite(this._encoder.encode(`${clean}\n`));
  }

  async writeRaw(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return this._enqueueWrite(data);
  }

  _enqueueWrite(uint8) {
    if (!this.connected || !this.writer || this._closing) {
      return Promise.reject(new Error('串口未连接'));
    }
    const job = this._writeQueue.then(async () => {
      if (!this.writer || this._closing) {
        throw new Error('串口已关闭');
      }
      await this.writer.write(uint8);
    });
    this._writeQueue = job.catch(() => {});
    return job;
  }

  async disconnect() {
    if (this._closing) return;
    this._closing = true;
    const port = this.port;

    if (port) {
      try {
        port.removeEventListener('disconnect', this._onPortDisconnect);
      } catch {
        // ignore
      }
    }

    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch {
        // ignore
      }
    }

    if (this._readLoopPromise) {
      try {
        await this._readLoopPromise;
      } catch {
        // ignore
      }
      this._readLoopPromise = null;
    }

    if (this.writer) {
      try {
        this.writer.releaseLock();
      } catch {
        // ignore
      }
      this.writer = null;
    }

    if (port) {
      try {
        await port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }

    const wasConnected = this.connected;
    this._closing = false;
    if (wasConnected) {
      this.emitState(false, '串口已断开');
    } else {
      this.connected = false;
    }
  }
}
