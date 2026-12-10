import { BaseTransport } from './base.js';

/**
 * 内置虚拟 Grbl_ESP32 控制器模拟器。
 * 支持运动插补、实时坐标与状态汇报、暂停/恢复/软复位、$$ / $S 读写以及 [ESPxxx] 指令。
 */
export class SimulatorTransport extends BaseTransport {
  constructor() {
    super('simulator', '虚拟 Grbl_ESP32 模拟器');
    this.state = 'Idle';
    this.mpos = { x: 0, y: 0, z: 0 };
    this.wco = { x: 0, y: 0, z: 0 };
    this.absMode = true;
    this.feedRate = 5000;
    this.spindleS = 0;
    this._queue = [];
    this._activeSegment = null;
    this._tickTimer = null;
    this._settings = {
      $0: '10',
      $1: '255',
      $2: '0',
      $3: '0',
      $4: '0',
      $5: '0',
      $6: '0',
      $10: '1',
      $11: '0.010',
      $12: '0.002',
      $13: '0',
      $20: '0',
      $21: '0',
      $22: '1',
      $23: '3',
      $24: '200.000',
      $25: '1000.000',
      $26: '250',
      $27: '1.000',
      $30: '1000.000',
      $31: '0.000',
      $32: '0',
      $100: '80.000',
      $101: '80.000',
      $102: '400.000',
      $110: '12000.000',
      $111: '12000.000',
      $112: '5000.000',
      $120: '1500.000',
      $121: '1500.000',
      $122: '800.000',
      $130: '300.000',
      $131: '300.000',
      $132: '50.000',
    };
    this._espSettings = {
      '$Stepper/IdleTime': '255',
      '$X/StepsPerMm': '80.000',
      '$Y/StepsPerMm': '80.000',
      '$Z/StepsPerMm': '400.000',
      '$X/MaxRate': '12000.000',
      '$Y/MaxRate': '12000.000',
      '$Z/MaxRate': '5000.000',
      '$X/Acceleration': '1500.000',
      '$Y/Acceleration': '1500.000',
      '$Z/Acceleration': '800.000',
      '$Spindle/PWM/Frequency': '5000',
      '$Radio/Mode': 'STA',
      '$Sta/SSID': 'Studio-WiFi',
      '$Bluetooth/Name': 'MakeDie_Write',
    };
    this.mockPaperConfig = {
      cmd: 'G90G0 X0Y0',
      failCount: 0,
      failCode: 90,
    };
  }

  setMockPaperOut(failCount = 1, cmd = 'G90G0 X0Y0', failCode = 90) {
    this.mockPaperConfig = {
      cmd: String(cmd || 'G90G0 X0Y0').trim(),
      failCount: Math.max(0, Number(failCount || 0)),
      failCode: Number(failCode || 90),
    };
  }

  async connect() {
    this.state = 'Idle';
    this.mpos = { x: 0, y: 0, z: 0 };
    this.wco = { x: 0, y: 0, z: 0 };
    this._queue = [];
    this._activeSegment = null;
    this._startTick();
    this.emitState(true, '已连接虚拟 Grbl_ESP32 模拟器');
    setTimeout(() => {
      if (this.connected) {
        this.emitLine("Grbl 1.3a ['$' for help]");
        this.emitLine('[MSG:Using virtual Grbl_ESP32 simulator]');
      }
    }, 30);
    return true;
  }

  _startTick() {
    this._stopTick();
    let lastTime = performance.now();
    this._tickTimer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (this.state === 'Hold' || this.state === 'Alarm') return;

      if (!this._activeSegment && this._queue.length > 0) {
        this._activeSegment = this._queue.shift();
      }
      if (!this._activeSegment) {
        if (this.state === 'Run' || this.state === 'Jog') {
          this.state = 'Idle';
        }
        return;
      }

      const seg = this._activeSegment;
      if (seg.type === 'dwell') {
        seg.remaining -= dt;
        if (seg.remaining <= 0) {
          this._activeSegment = null;
        }
        return;
      }

      const dx = seg.tx - this.mpos.x;
      const dy = seg.ty - this.mpos.y;
      const dz = seg.tz - this.mpos.z;
      const dist = Math.hypot(dx, dy, dz);
      // 模拟加速倍率（使预览体验流畅且不过慢）
      const mmPerSec = Math.max(20, (seg.feed / 60) * 1.6);
      const step = mmPerSec * dt;

      if (dist <= step || dist < 0.001) {
        this.mpos.x = seg.tx;
        this.mpos.y = seg.ty;
        this.mpos.z = seg.tz;
        this._activeSegment = null;
        if (this._queue.length === 0) {
          this.state = 'Idle';
        }
      } else {
        const ratio = step / dist;
        this.mpos.x += dx * ratio;
        this.mpos.y += dy * ratio;
        this.mpos.z += dz * ratio;
      }
    }, 25);
  }

  _stopTick() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
  }

  _formatStatus() {
    const wposX = (this.mpos.x - this.wco.x).toFixed(3);
    const wposY = (this.mpos.y - this.wco.y).toFixed(3);
    const wposZ = (this.mpos.z - this.wco.z).toFixed(3);
    const mX = this.mpos.x.toFixed(3);
    const mY = this.mpos.y.toFixed(3);
    const mZ = this.mpos.z.toFixed(3);
    return `<${this.state}|MPos:${mX},${mY},${mZ}|WPos:${wposX},${wposY},${wposZ}|FS:${Math.round(this.feedRate)},${Math.round(this.spindleS)}>`;
  }

  async writeRaw(bytes) {
    if (!this.connected) throw new Error('模拟器未连接');
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (const b of arr) {
      if (b === 0x3f) {
        this.emitLine(this._formatStatus());
      } else if (b === 0x21) {
        if (this.state === 'Run' || this.state === 'Jog') {
          this.state = 'Hold';
        }
      } else if (b === 0x7e) {
        if (this.state === 'Hold') {
          this.state = this._activeSegment || this._queue.length > 0 ? 'Run' : 'Idle';
        }
      } else if (b === 0x18) {
        this._queue = [];
        this._activeSegment = null;
        this.state = 'Idle';
        this.emitLine("Grbl 1.3a ['$' for help]");
      }
    }
  }

  async writeLine(line) {
    if (!this.connected) throw new Error('模拟器未连接');
    const raw = String(line ?? '').trim();
    if (!raw) return;
    this.emitTx(raw);

    const upper = raw.toUpperCase();

    if (raw === '$$') {
      for (const [k, v] of Object.entries(this._settings)) {
        this.emitLine(`${k}=${v}`);
      }
      this.emitLine('ok');
      return;
    }

    if (raw === '$S') {
      for (const [k, v] of Object.entries(this._espSettings)) {
        this.emitLine(`${k}=${v}`);
      }
      this.emitLine('ok');
      return;
    }

    if (raw === '$X') {
      if (this.state === 'Alarm') this.state = 'Idle';
      this.emitLine('[MSG:Caution: Unlocked]');
      this.emitLine('ok');
      return;
    }

    if (upper === '$H' || upper === '$HZ') {
      this._queue = [];
      this._activeSegment = null;
      if (upper === '$HZ') {
        this.mpos.z = 0;
      } else {
        this.mpos = { x: 0, y: 0, z: 0 };
      }
      this.state = 'Idle';
      this.emitLine('ok');
      return;
    }

    if (upper === '$RST=*') {
      this.emitLine('[MSG:Restoring defaults]');
      this.emitLine('ok');
      return;
    }

    if (upper === '$WHO') {
      this.emitLine('<[UID:SIM-ESP32-2026]>');
      this.emitLine('<[INF:Grbl_ESP32_Sim v1.3a]>');
      this.emitLine('ok');
      return;
    }

    if (upper.startsWith('[ESP')) {
      this._handleEspCommand(raw);
      return;
    }

    if (raw.startsWith('$') && raw.includes('=') && !upper.startsWith('$J=')) {
      const idx = raw.indexOf('=');
      const k = raw.slice(0, idx).trim();
      const v = raw.slice(idx + 1).trim();
      if (k in this._espSettings || k.includes('/')) {
        this._espSettings[k] = v;
      } else {
        this._settings[k] = v;
      }
      this.emitLine('ok');
      return;
    }

    if (this.mockPaperConfig?.cmd && raw === this.mockPaperConfig.cmd) {
      if (this.mockPaperConfig.failCount > 0) {
        this.mockPaperConfig.failCount -= 1;
        const code = this.mockPaperConfig.failCode || 90;
        this.emitLine(`[MSG:[PaperM30] Auto paper change returned error=${code}]`);
        this.emitLine(`error:${code}`);
        return;
      }
      this._executeMotionLine(raw);
      this.emitLine('[MSG:[PaperM30] Auto paper change ok]');
      this.emitLine('ok');
      return;
    }

    // 解析运动指令
    this._executeMotionLine(raw);
    this.emitLine('ok');
  }

  _handleEspCommand(raw) {
    const u = raw.toUpperCase();
    if (u.startsWith('[ESP110]')) {
      const arg = raw.slice(8).trim();
      if (arg) {
        this._espSettings['$Radio/Mode'] = arg;
        this.emitLine(arg === 'BT' ? 'BT Started with Grbl_ESP32_Writer' : `Connected with 192.168.1.88`);
      } else {
        this.emitLine(`$Radio/Mode=${this._espSettings['$Radio/Mode']}`);
      }
    } else if (u === '[ESP111]') {
      this.emitLine('192.168.1.88');
    } else if (u === '[ESP200]') {
      this.emitLine('SD card detected');
    } else if (u === '[ESP410]') {
      this.emitLine(
        JSON.stringify({
          AP_LIST: [
            { SSID: 'Studio-WiFi', SIGNAL: '92', IS_PROTECTED: '1' },
            { SSID: 'Lab-2.4G', SIGNAL: '68', IS_PROTECTED: '1' },
            { SSID: 'Guest-Net', SIGNAL: '35', IS_PROTECTED: '0' },
          ],
        })
      );
    }
    this.emitLine('ok');
  }

  _executeMotionLine(raw) {
    const clean = raw.replace(/\([^)]*\)/g, '').split(';')[0].trim();
    if (!clean) return;

    const isJog = clean.toUpperCase().startsWith('$J=');
    const body = isJog ? clean.slice(3) : clean;
    const upper = body.toUpperCase();

    let localAbs = this.absMode;
    if (upper.includes('G90')) {
      localAbs = true;
      if (!isJog) this.absMode = true;
    }
    if (upper.includes('G91')) {
      localAbs = false;
      if (!isJog) this.absMode = false;
    }

    const numFor = (axis) => {
      const m = upper.match(new RegExp(`${axis}([+-]?\\d+(?:\\.\\d+)?)`));
      return m ? Number(m[1]) : null;
    };

    if (/G92\b/.test(upper)) {
      const nx = numFor('X');
      const ny = numFor('Y');
      const nz = numFor('Z');
      if (nx !== null) this.wco.x = this.mpos.x - nx;
      if (ny !== null) this.wco.y = this.mpos.y - ny;
      if (nz !== null) this.wco.z = this.mpos.z - nz;
      return;
    }

    if (/G4\b/.test(upper)) {
      const p = numFor('P');
      if (p !== null && p > 0) {
        this._queue.push({ type: 'dwell', remaining: Math.min(p, 2.0) });
        this.state = 'Run';
      }
      return;
    }

    const fVal = numFor('F');
    if (fVal !== null && fVal > 0) {
      this.feedRate = fVal;
    }

    const sVal = numFor('S');
    if (sVal !== null) {
      this.spindleS = sVal;
    }

    const xVal = numFor('X');
    const yVal = numFor('Y');
    const zVal = numFor('Z');

    if (xVal === null && yVal === null && zVal === null) return;

    const last = this._queue.length > 0 ? this._queue[this._queue.length - 1] : this._activeSegment;
    const baseX = last && last.tx !== undefined ? last.tx : this.mpos.x;
    const baseY = last && last.ty !== undefined ? last.ty : this.mpos.y;
    const baseZ = last && last.tz !== undefined ? last.tz : this.mpos.z;

    const tx = xVal !== null ? (localAbs ? this.wco.x + xVal : baseX + xVal) : baseX;
    const ty = yVal !== null ? (localAbs ? this.wco.y + yVal : baseY + yVal) : baseY;
    const tz = zVal !== null ? (localAbs ? this.wco.z + zVal : baseZ + zVal) : baseZ;

    const isRapid = /\bG0\b|\bG00\b/.test(upper);
    const feed = isRapid ? 12000 : fVal || this.feedRate || 5000;

    this._queue.push({ type: 'move', tx, ty, tz, feed });
    this.state = isJog ? 'Jog' : 'Run';
  }

  async disconnect() {
    this._stopTick();
    this._queue = [];
    this._activeSegment = null;
    if (this.connected) {
      this.emitState(false, '模拟器已断开');
    }
  }
}
