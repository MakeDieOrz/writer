import { BaseTransport } from './base.js';

/**
 * Grbl_ESP32 / ESP32 常见 BLE GATT 串口服务 UUID 配置表。
 */
export const BLE_UART_PROFILES = {
  nus: {
    key: 'nus',
    label: 'Nordic UART (NUS)',
    service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    tx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
    rx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  },
  hm10: {
    key: 'hm10',
    label: 'HM-10 / ESP32 BLE UART (FFE0)',
    service: '0000ffe0-0000-1000-8000-00805f9b34fb',
    tx: '0000ffe1-0000-1000-8000-00805f9b34fb',
    rx: '0000ffe1-0000-1000-8000-00805f9b34fb',
  },
  issc: {
    key: 'issc',
    label: 'ISSC / Microchip Transparent UART',
    service: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    tx: '49535343-8841-43f4-a8d4-ecbe34729bb3',
    rx: '49535343-1e4d-4bd9-ba61-23c647249616',
  },
};

const ALL_BLE_SERVICES = Object.values(BLE_UART_PROFILES).map((p) => p.service);

/**
 * Web Bluetooth (BLE GATT UART) 传输实现。
 * 注意：Web Bluetooth 仅支持 BLE (GATT) 设备；经典蓝牙 SPP (如 ESP32 Classic BT [ESP110]BT / HC-05)
 * 在桌面系统配对后会映射为虚拟 COM/tty 串口，请使用“USB 串口”模式连接。
 */
export class BluetoothTransport extends BaseTransport {
  constructor() {
    super('bluetooth', '蓝牙 BLE (Web Bluetooth)');
    this.device = null;
    this.server = null;
    this.service = null;
    this.txChar = null;
    this.rxChar = null;
    this.mtu = 20;
    this.activeProfile = 'auto';
    this._decoder = new TextDecoder();
    this._encoder = new TextEncoder();
    this._lineBuffer = '';
    this._closing = false;
    this._writeQueue = Promise.resolve();
    this._onNotify = (ev) => this._handleNotification(ev);
    this._onDisconnected = () => this._handleUnexpectedDisconnect();
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  async connect(options = {}) {
    if (!BluetoothTransport.isSupported()) {
      throw new Error(
        '当前浏览器不支持 Web Bluetooth (BLE)。请使用桌面/Android 版 Chrome 或 Edge（iOS 可使用 Bluefy）；若设备为经典蓝牙 SPP，请在系统配对后用“USB 串口”模式选择虚拟串口。'
      );
    }

    if (this.connected) {
      await this.disconnect();
    }

    const profile = String(options.profile || 'auto').trim().toLowerCase();
    const mtu = Math.max(20, Math.min(240, Number(options.mtu || 20)));
    const customSvc = String(options.serviceUuid || '').trim().toLowerCase();

    const optionalServices = [...ALL_BLE_SERVICES];
    if (customSvc && !optionalServices.includes(customSvc)) {
      optionalServices.push(customSvc);
    }

    let requestOptions;
    if (profile === 'all') {
      requestOptions = {
        acceptAllDevices: true,
        optionalServices,
      };
    } else if (profile === 'custom' && customSvc) {
      requestOptions = {
        filters: [{ services: [customSvc] }],
        optionalServices,
      };
    } else if (BLE_UART_PROFILES[profile]) {
      requestOptions = {
        filters: [{ services: [BLE_UART_PROFILES[profile].service] }],
        optionalServices,
      };
    } else {
      requestOptions = {
        filters: ALL_BLE_SERVICES.map((uuid) => ({ services: [uuid] })),
        optionalServices,
      };
    }

    const device = await navigator.bluetooth.requestDevice(requestOptions);
    this._closing = false;
    this._lineBuffer = '';
    this.mtu = mtu;
    this.activeProfile = profile;
    this.device = device;
    device.addEventListener('gattserverdisconnected', this._onDisconnected);

    const server = await device.gatt.connect();
    this.server = server;

    const resolved = await this._resolveUartCharacteristics(server, profile, options);
    this.service = resolved.service;
    this.txChar = resolved.txChar;
    this.rxChar = resolved.rxChar;

    if (this.rxChar) {
      this.rxChar.addEventListener('characteristicvaluechanged', this._onNotify);
      await this.rxChar.startNotifications();
    }

    const devName = device.name || 'BLE Grbl_ESP32';
    this.emitState(true, `已连接蓝牙 BLE: ${devName}`);

    // 发送轻量状态查询唤醒回应
    try {
      await this.writeRaw(new Uint8Array([0x0d, 0x0a]));
      await new Promise((r) => setTimeout(r, 200));
      if (this.connected) {
        await this.writeRaw(new Uint8Array([0x3f]));
      }
    } catch {
      // 某些模块首次唤醒无需强制响应
    }

    return true;
  }

  async _resolveUartCharacteristics(server, profile, options) {
    const candidateProfiles =
      profile === 'custom' && options.serviceUuid
        ? [
            {
              key: 'custom',
              service: String(options.serviceUuid).trim().toLowerCase(),
              tx: String(options.txUuid || '').trim().toLowerCase(),
              rx: String(options.rxUuid || '').trim().toLowerCase(),
            },
            ...Object.values(BLE_UART_PROFILES),
          ]
        : BLE_UART_PROFILES[profile]
          ? [BLE_UART_PROFILES[profile], ...Object.values(BLE_UART_PROFILES).filter((p) => p.key !== profile)]
          : Object.values(BLE_UART_PROFILES);

    let lastErr = null;
    for (const p of candidateProfiles) {
      try {
        const service = await server.getPrimaryService(p.service);
        const chars = await service.getCharacteristics();

        let txChar = p.tx ? chars.find((c) => c.uuid.toLowerCase() === p.tx) : null;
        let rxChar = p.rx ? chars.find((c) => c.uuid.toLowerCase() === p.rx) : null;

        if (!txChar) {
          txChar = chars.find((c) => c.properties?.writeWithoutResponse || c.properties?.write);
        }
        if (!rxChar) {
          rxChar = chars.find((c) => c.properties?.notify || c.properties?.indicate);
        }

        if (txChar && rxChar) {
          return { service, txChar, rxChar };
        }
      } catch (err) {
        lastErr = err;
      }
    }

    throw new Error(
      `设备 ${this.device?.name || ''} 未找到兼容 BLE UART 串口特征值（NUS / FFE0 / ISSC）${lastErr ? `: ${lastErr.message}` : ''}`
    );
  }

  _handleNotification(ev) {
    const dv = ev?.target?.value;
    if (!dv) return;
    const text = this._decoder.decode(dv, { stream: true });
    if (!text) return;
    this._lineBuffer += text;
    const parts = this._lineBuffer.split(/\r\n|\n|\r/);
    this._lineBuffer = parts.pop() ?? '';
    for (const raw of parts) {
      const line = raw.trim();
      if (line) this.emitLine(line);
    }
  }

  async _writeChunked(bytes) {
    if (!this.connected || !this.txChar) {
      throw new Error('蓝牙 BLE 尚未连接');
    }
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const step = Math.max(20, Number(this.mtu || 20));
    const useNoResp = Boolean(this.txChar.properties?.writeWithoutResponse);

    for (let offset = 0; offset < arr.length; offset += step) {
      if (!this.connected || !this.txChar) {
        throw new Error('蓝牙 BLE 连接已断开');
      }
      const chunk = arr.slice(offset, offset + step);
      if (useNoResp && typeof this.txChar.writeValueWithoutResponse === 'function') {
        await this.txChar.writeValueWithoutResponse(chunk);
      } else if (typeof this.txChar.writeValueWithResponse === 'function') {
        await this.txChar.writeValueWithResponse(chunk);
      } else {
        await this.txChar.writeValue(chunk);
      }
      if (arr.length > step) {
        await new Promise((r) => setTimeout(r, 8));
      }
    }
  }

  async writeLine(line) {
    const clean = String(line ?? '').replace(/[\r\n]+/g, '');
    if (!clean) return;
    if (!this.connected) throw new Error('蓝牙 BLE 尚未连接');
    this.emitTx(clean);
    const payload = this._encoder.encode(`${clean}\n`);
    const job = this._writeQueue.then(() => this._writeChunked(payload));
    this._writeQueue = job.catch(() => {});
    return job;
  }

  async writeRaw(bytes) {
    if (!this.connected) throw new Error('蓝牙 BLE 尚未连接');
    const job = this._writeQueue.then(() => this._writeChunked(bytes));
    this._writeQueue = job.catch(() => {});
    return job;
  }

  _handleUnexpectedDisconnect() {
    if (this._closing) return;
    this._cleanupRefs();
    this.emitState(false, '蓝牙 BLE 设备已断开');
  }

  _cleanupRefs() {
    if (this.rxChar) {
      try {
        this.rxChar.removeEventListener('characteristicvaluechanged', this._onNotify);
      } catch {
        // ignore
      }
    }
    if (this.device) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this._onDisconnected);
      } catch {
        // ignore
      }
    }
    this.txChar = null;
    this.rxChar = null;
    this.service = null;
    this.server = null;
  }

  async disconnect() {
    this._closing = true;
    const rx = this.rxChar;
    const dev = this.device;

    if (rx) {
      try {
        rx.removeEventListener('characteristicvaluechanged', this._onNotify);
        await rx.stopNotifications();
      } catch {
        // ignore
      }
    }

    this._cleanupRefs();

    if (dev?.gatt?.connected) {
      try {
        dev.gatt.disconnect();
      } catch {
        // ignore
      }
    }
    this.device = null;

    const wasConnected = this.connected;
    this._closing = false;
    if (wasConnected) {
      this.emitState(false, '蓝牙 BLE 已断开');
    } else {
      this.connected = false;
    }
  }
}
