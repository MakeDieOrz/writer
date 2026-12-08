/**
 * 统一设备传输抽象基类。
 * 事件：
 * - 'line'  -> detail: { text: string }
 * - 'tx'    -> detail: { text: string }
 * - 'state' -> detail: { connected: boolean, info?: string }
 * - 'error' -> detail: { error: Error | string }
 */
export class BaseTransport extends EventTarget {
  constructor(id, name) {
    super();
    this.id = id;
    this.name = name;
    this.connected = false;
  }

  async connect(_options = {}) {
    throw new Error('connect() must be implemented by subclass');
  }

  async disconnect() {
    throw new Error('disconnect() must be implemented by subclass');
  }

  async writeLine(_line) {
    throw new Error('writeLine() must be implemented by subclass');
  }

  async writeRaw(_bytes) {
    throw new Error('writeRaw() must be implemented by subclass');
  }

  emitLine(text) {
    this.dispatchEvent(new CustomEvent('line', { detail: { text } }));
  }

  emitTx(text) {
    this.dispatchEvent(new CustomEvent('tx', { detail: { text } }));
  }

  emitState(connected, info = '') {
    this.connected = Boolean(connected);
    this.dispatchEvent(new CustomEvent('state', { detail: { connected: this.connected, info } }));
  }

  emitError(error) {
    this.dispatchEvent(new CustomEvent('error', { detail: { error } }));
  }
}
