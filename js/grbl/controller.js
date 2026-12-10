import { validateGcodeLines } from './gcode.js';

/**
 * Grbl / Grbl_ESP32 错误与警报中文释义映射。
 */
export const GRBL_ERRORS = {
  'error:1': 'G-code 词首必须为字母，指令格式可能有误',
  'error:2': '数值格式无效或缺少预期数值（请检查是否包含科学计数法或 NaN）',
  'error:3': '存在 Grbl 无法识别或不支持的 $ 系统指令',
  'error:4': '接收到了负值，但预期为正值',
  'error:5': '未通过设置启用归位循环 ($22 / $Homing/Enable)',
  'error:6': '最小步进脉冲时间必须大于 3 微秒',
  'error:7': 'EEPROM / NVS 读取失败，已恢复默认值',
  'error:8': 'Grbl 的 $ 指令仅支持在空闲 (Idle) 状态下使用（可尝试 $X 解锁）',
  'error:9': 'G-code 在报警或锁定状态下被阻止（请发送 $X 解锁）',
  'error:10': '未启用归位，无法启用软限位',
  'error:11': '单行指令字符数超过最大限制',
  'error:12': '设置值超过了固件支持的最大步进速率',
  'error:13': '安全门检测已触发',
  'error:14': '启动行超过长度限制',
  'error:15': '手动点动目标超出了机器行程',
  'error:16': '点动命令缺少 = 或包含禁止的 G 代码',
  'error:20': '包含不支持或无效的 G-code 命令',
  'error:21': '同一行中出现冲突的同模态组 G-code',
  'error:22': '进给速率 (F) 尚未设置或未定义',
  'error:23': '指令参数要求整数值',
  'ALARM:1': '硬限位触发：机器已急停，建议重新回零',
  'ALARM:2': '运动目标超出软限位行程：位置已保留，可解锁检查',
  'ALARM:3': '运动过程中被复位：位置可能丢失，建议重新回零',
  'ALARM:6': '归位过程中收到复位指令，归位失败',
  'ALARM:7': '归位过程中安全门打开，归位失败',
  'ALARM:8': '归位脱离限位开关失败，请检查限位接线或拉离距离',
  'ALARM:9': '归位搜索限位开关失败，请检查限位开关与方向设置',
};

/**
 * 常用 Grbl 及 Grbl_ESP32 固件参数说明。
 */
export const GRBL_SETTING_DESCRIPTIONS = {
  $0: '步进脉冲时间（微秒，建议 10）',
  $1: '电机空闲保持延迟（毫秒，255 为常锁电机）',
  $2: '步进脉冲反相掩码',
  $3: '电机方向反转掩码（1:X 2:Y 4:Z 3:XY）',
  $4: '步进使能信号反相',
  $5: '限位开关信号反相',
  $6: '探针信号反相',
  $10: '状态报告掩码',
  $11: '节点偏差 (mm)',
  $12: '圆弧公差 (mm)',
  $13: '英寸报告开关 (0:mm)',
  $20: '软限位开关',
  $21: '硬限位开关',
  $22: '归位使能开关',
  $23: '归位方向反转掩码',
  $24: '归位精定位速度 (mm/min)',
  $25: '归位快速搜索速度 (mm/min)',
  $26: '归位限位去抖延迟 (ms)',
  $27: '归位脱离距离 (mm)',
  $30: '最大主轴转速 / 激光或舵机上限',
  $31: '最小主轴转速 / 舵机下限',
  $32: '激光模式开关',
  $100: 'X 轴脉冲当量 (steps/mm)',
  $101: 'Y 轴脉冲当量 (steps/mm)',
  $102: 'Z 轴脉冲当量 (steps/mm)',
  $103: 'A 轴脉冲当量 (steps/mm)',
  $110: 'X 轴最大速率 (mm/min)',
  $111: 'Y 轴最大速率 (mm/min)',
  $112: 'Z 轴最大速率 (mm/min)',
  $120: 'X 轴加速度 (mm/s²)',
  $121: 'Y 轴加速度 (mm/s²)',
  $122: 'Z 轴加速度 (mm/s²)',
  $130: 'X 轴最大行程 (mm)',
  $131: 'Y 轴最大行程 (mm)',
  $132: 'Z 轴最大行程 (mm)',
  '$Stepper/IdleTime': '电机空闲保持时间 (255 为锁定)',
  '$X/StepsPerMm': 'X 轴脉冲当量 (steps/mm)',
  '$Y/StepsPerMm': 'Y 轴脉冲当量 (steps/mm)',
  '$Z/StepsPerMm': 'Z 轴脉冲当量 (steps/mm)',
  '$X/MaxRate': 'X 轴最大速率 (mm/min)',
  '$Y/MaxRate': 'Y 轴最大速率 (mm/min)',
  '$Z/MaxRate': 'Z 轴最大速率 (mm/min)',
  '$X/Acceleration': 'X 轴加速度 (mm/s²)',
  '$Y/Acceleration': 'Y 轴加速度 (mm/s²)',
  '$Z/Acceleration': 'Z 轴加速度 (mm/s²)',
  '$Spindle/PWM/Frequency': 'PWM 频率 (Hz，舵机常用 50Hz，激光常用 5000Hz)',
  '$Radio/Mode': '无线模式 (NONE / STA / AP / BT)',
  '$Sta/SSID': 'Wi-Fi STA 目标热点名称',
  '$Sta/Password': 'Wi-Fi STA 密码',
  '$AP/SSID': 'Wi-Fi AP 热点名称',
  '$Bluetooth/Name': 'ESP32 蓝牙名称',
};

export function normalizeGrblErrorCode(raw) {
  const s = String(raw ?? '').trim();
  const m = s.match(/^(error|alarm)\s*:\s*(\d+)\b/i);
  if (m) {
    const prefix = m[1].toLowerCase() === 'alarm' ? 'ALARM' : 'error';
    return `${prefix}:${m[2]}`;
  }
  if (/^\d+$/.test(s)) {
    return `error:${s}`;
  }
  return null;
}

export function matchCustomErrorRule(line, customErrors = [], recentMessages = []) {
  if (!Array.isArray(customErrors) || customErrors.length === 0) return null;
  const lineStr = String(line ?? '').trim();
  const normLine = normalizeGrblErrorCode(lineStr);
  const recentJoined = [...(recentMessages || []), lineStr].join('\n').toLowerCase();

  let fallbackRule = null;
  for (const rule of customErrors) {
    if (!rule || rule.enabled === false) continue;
    const ruleCode = normalizeGrblErrorCode(rule.code);
    const msgSub = String(rule.msgMatch || '').trim().toLowerCase();

    if (ruleCode) {
      if (normLine === ruleCode) {
        if (msgSub && recentJoined.includes(msgSub)) {
          return rule;
        }
        if (!fallbackRule) fallbackRule = rule;
      }
    } else if (msgSub && recentJoined.includes(msgSub)) {
      return rule;
    }
  }
  return fallbackRule;
}

export function describeGrblError(line, customErrors = [], recentMessages = []) {
  const custom = matchCustomErrorRule(line, customErrors, recentMessages);
  if (custom?.label) {
    return `${line}（${custom.label}）`;
  }
  const norm = normalizeGrblErrorCode(line);
  if (norm && GRBL_ERRORS[norm]) {
    return `${line}（${GRBL_ERRORS[norm]}）`;
  }
  const exactKey = Object.keys(GRBL_ERRORS).find(
    (k) => String(line ?? '').trim().toLowerCase() === k.toLowerCase()
  );
  return exactKey ? `${line}（${GRBL_ERRORS[exactKey]}）` : line;
}

/**
 * 解析 Grbl 实时状态行: <Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:0.000,0.000,0.000>
 */
export function parseStatusReport(line, wcoCache = { x: 0, y: 0, z: 0 }) {
  if (!line || !line.startsWith('<') || !line.endsWith('>')) return null;
  const parts = line.slice(1, -1).split('|');
  if (parts.length === 0) return null;

  const state = parts[0].split(':')[0];
  let mpos = null;
  let wpos = null;
  let wco = { ...wcoCache };
  let feed = 0;
  let spindle = 0;
  let sd = null;

  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i];
    if (seg.startsWith('MPos:')) {
      const [x, y, z] = seg.slice(5).split(',').map(Number);
      mpos = { x: x || 0, y: y || 0, z: z || 0 };
    } else if (seg.startsWith('WPos:')) {
      const [x, y, z] = seg.slice(5).split(',').map(Number);
      wpos = { x: x || 0, y: y || 0, z: z || 0 };
    } else if (seg.startsWith('WCO:')) {
      const [x, y, z] = seg.slice(4).split(',').map(Number);
      wco = { x: x || 0, y: y || 0, z: z || 0 };
    } else if (seg.startsWith('FS:')) {
      const [f, s] = seg.slice(3).split(',').map(Number);
      feed = f || 0;
      spindle = s || 0;
    } else if (seg.startsWith('F:')) {
      feed = Number(seg.slice(2)) || 0;
    } else if (seg.startsWith('SD:')) {
      const [pct, file] = seg.slice(3).split(',');
      sd = { percent: Number(pct) || 0, file: file || '' };
    }
  }

  if (mpos && !wpos) {
    wpos = {
      x: mpos.x - wco.x,
      y: mpos.y - wco.y,
      z: mpos.z - wco.z,
    };
  } else if (wpos && !mpos) {
    mpos = {
      x: wpos.x + wco.x,
      y: wpos.y + wco.y,
      z: wpos.z + wco.z,
    };
  }

  return { state, mpos, wpos, wco, feed, spindle, sd, raw: line };
}

/**
 * Grbl_ESP32 主控制器。
 * 管理连接状态、250ms 实时状态轮询、单条命令等待、128B RX 流控、暂停/恢复/急停。
 */
export class GrblController extends EventTarget {
  constructor() {
    super();
    this.transport = null;
    this.sendMode = 'buffered'; // 'buffered' | 'sequential_ack'
    this.rxBufferSize = 128;
    this.wco = { x: 0, y: 0, z: 0 };
    this.status = {
      state: 'Disconnected',
      mpos: { x: 0, y: 0, z: 0 },
      wpos: { x: 0, y: 0, z: 0 },
      feed: 0,
      spindle: 0,
      sd: null,
    };

    this._pollTimer = null;
    this._pollEnabled = true;
    this._pendingCommand = null;
    this._cmdQueue = Promise.resolve();
    this.customErrors = [];
    this._recentMessages = [];

    // 作业流控状态
    this._jobRunning = false;
    this._jobPaused = false;
    this._jobAborted = false;
    this._jobPauseResolvers = [];
    this._streamHandler = null;

    this._onLine = this._handleLine.bind(this);
    this._onTx = this._handleTx.bind(this);
    this._onState = this._handleState.bind(this);
    this._onError = this._handleError.bind(this);
  }

  setCustomErrors(rules = []) {
    this.customErrors = Array.isArray(rules) ? rules.map((r) => ({ ...r })) : [];
  }

  _buildGrblError(line) {
    const customRule = matchCustomErrorRule(line, this.customErrors, this._recentMessages);
    const msgText = describeGrblError(line, this.customErrors, this._recentMessages);
    const err = new Error(msgText);
    err.grblLine = line;
    err.grblCode = normalizeGrblErrorCode(line);
    err.customRule = customRule ? { ...customRule } : null;
    err.lastMsg = this._recentMessages[this._recentMessages.length - 1] || '';
    return err;
  }
  get isConnected() {
    return Boolean(this.transport && this.transport.connected);
  }

  get isJobRunning() {
    return this._jobRunning;
  }

  get isJobPaused() {
    return this._jobPaused;
  }

  attachTransport(transport) {
    if (this.transport === transport) return;
    if (this.transport) {
      this.transport.removeEventListener('line', this._onLine);
      this.transport.removeEventListener('tx', this._onTx);
      this.transport.removeEventListener('state', this._onState);
      this.transport.removeEventListener('error', this._onError);
    }
    this.transport = transport;
    if (transport) {
      transport.addEventListener('line', this._onLine);
      transport.addEventListener('tx', this._onTx);
      transport.addEventListener('state', this._onState);
      transport.addEventListener('error', this._onError);
    }
  }

  async connect(transport, options = {}) {
    if (this.isConnected) {
      await this.disconnect();
    }
    this.attachTransport(transport);
    await transport.connect(options);
    this.startPolling();
  }

  async disconnect() {
    this.stopPolling();
    this._abortActiveJob('连接已断开');
    if (this.transport) {
      await this.transport.disconnect();
    }
    this.status = {
      state: 'Disconnected',
      mpos: { x: 0, y: 0, z: 0 },
      wpos: { x: 0, y: 0, z: 0 },
      feed: 0,
      spindle: 0,
      sd: null,
    };
    this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
  }

  startPolling() {
    this.stopPolling();
    this._pollTimer = setInterval(() => {
      if (!this.isConnected || !this._pollEnabled) return;
      // Wi-Fi 模式下若正在跑单条同步 HTTP 命令则稍微避让
      if (this.transport?.id === 'wifi' && this._pendingCommand) return;
      // 蓝牙 BLE / 高速作业期间降频状态轮询，避免串口或 GATT 拥塞
      const pollMinGap = this.transport?.id === 'bluetooth' ? 750 : 420;
      if (this._jobRunning && Date.now() - (this._lastJobPollTs || 0) < pollMinGap) return;
      if (this.transport?.id === 'bluetooth' && this._pendingCommand) return;
      this._lastJobPollTs = Date.now();
      this.transport.writeRaw(new Uint8Array([0x3f])).catch(() => {});
    }, 250);
  }

  stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  _handleState(ev) {
    const { connected, info } = ev.detail;
    if (!connected) {
      this.stopPolling();
      this._abortActiveJob(info || '设备已断开');
      this.status.state = 'Disconnected';
      this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
    } else {
      this.status.state = 'Idle';
      this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
    }
    this.dispatchEvent(new CustomEvent('connection', { detail: { connected, info } }));
  }

  _handleError(ev) {
    const err = ev.detail?.error;
    const msg = err instanceof Error ? err.message : String(err || '未知通信错误');
    this.dispatchEvent(new CustomEvent('log', { detail: { dir: 'err', text: msg } }));
  }

  _handleTx(ev) {
    this.dispatchEvent(new CustomEvent('log', { detail: { dir: 'tx', text: ev.detail.text } }));
  }

  _handleLine(ev) {
    const line = ev.detail?.text;
    if (!line) return;

    // 1. 优先拦截实时状态报告 <...>，不让它污染单条指令队列或缓冲 ok 计数
    if (line.startsWith('<') && line.endsWith('>')) {
      const parsed = parseStatusReport(line, this.wco);
      if (parsed) {
        this.wco = parsed.wco;
        this.status = {
          state: parsed.state,
          mpos: parsed.mpos || this.status.mpos,
          wpos: parsed.wpos || this.status.wpos,
          feed: parsed.feed,
          spindle: parsed.spindle,
          sd: parsed.sd,
        };
        this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
        return;
      }
    }

    if (line.startsWith('[MSG:')) {
      this._recentMessages.push(line);
      if (this._recentMessages.length > 6) this._recentMessages.shift();
    }

    const isAlarm = line.toUpperCase().startsWith('ALARM:');
    const isErr = line.toLowerCase().startsWith('error:');
    this.dispatchEvent(
      new CustomEvent('log', {
        detail: {
          dir: isAlarm || isErr ? 'err' : 'rx',
          text: isAlarm || isErr ? describeGrblError(line, this.customErrors, this._recentMessages) : line,
        },
      })
    );

    if (isAlarm) {
      this.status.state = 'Alarm';
      this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
    }

    // 2. 若在流控任务中，交给流控接收器
    if (this._streamHandler) {
      this._streamHandler(line);
    }

    // 3. 若有等待中的单条指令
    if (this._pendingCommand) {
      const pending = this._pendingCommand;
      const lower = line.toLowerCase();
      if (lower === 'ok') {
        clearTimeout(pending.timer);
        this._pendingCommand = null;
        pending.resolve(pending.lines);
      } else if (lower.startsWith('error:') || line.toUpperCase().startsWith('ALARM:')) {
        clearTimeout(pending.timer);
        this._pendingCommand = null;
        pending.reject(this._buildGrblError(line));
      } else {
        pending.lines.push(line);
      }
    }
  }

  /**
   * 发送单条指令并等待 ok 返回所有响应行。
   */
  sendCommand(command, { timeoutMs = 5000 } = {}) {
    if (!this.isConnected) {
      return Promise.reject(new Error('设备未连接'));
    }
    const clean = String(command ?? '').trim();
    if (!clean) return Promise.resolve([]);

    const run = this._cmdQueue.then(
      () =>
        new Promise((resolve, reject) => {
          const lines = [];
          const timer = setTimeout(() => {
            if (this._pendingCommand?.resolve === resolve) {
              this._pendingCommand = null;
            }
            reject(new Error(`指令超时 (${timeoutMs}ms): ${clean}`));
          }, timeoutMs);

          this._pendingCommand = { lines, resolve, reject, timer };
          this.transport.writeLine(clean).catch((err) => {
            clearTimeout(timer);
            if (this._pendingCommand?.resolve === resolve) {
              this._pendingCommand = null;
            }
            reject(err);
          });
        })
    );
    this._cmdQueue = run.catch(() => {});
    return run;
  }

  async queryStatus() {
    if (!this.isConnected) return;
    await this.transport.writeRaw(new Uint8Array([0x3f]));
  }

  async feedHold() {
    if (!this.isConnected) return;
    this._jobPaused = true;
    await this.transport.writeRaw(new Uint8Array([0x21]));
    this.dispatchEvent(new CustomEvent('log', { detail: { dir: 'sys', text: '发送实时暂停 (!)' } }));
    this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot() }));
  }

  async cycleStart() {
    if (!this.isConnected) return;
    this._jobPaused = false;
    while (this._jobPauseResolvers.length > 0) {
      const fn = this._jobPauseResolvers.shift();
      fn();
    }
    await this.transport.writeRaw(new Uint8Array([0x7e]));
    this.dispatchEvent(new CustomEvent('log', { detail: { dir: 'sys', text: '发送实时恢复 (~)' } }));
    this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot() }));
  }

  async softReset({ unlockAfter = false } = {}) {
    if (!this.isConnected) return;
    this._abortActiveJob('用户急停复位');
    await this.transport.writeRaw(new Uint8Array([0x21])).catch(() => {});
    await this.transport.writeRaw(new Uint8Array([0x18]));
    this.dispatchEvent(new CustomEvent('log', { detail: { dir: 'sys', text: '发送软复位 (0x18)' } }));
    if (unlockAfter) {
      await new Promise((r) => setTimeout(r, 900));
      if (this.isConnected) {
        await this.unlock().catch(() => {});
      }
    }
  }

  async unlock() {
    return this.sendCommand('$X', { timeoutMs: 3000 });
  }

  async home(axis = '') {
    const cmd = axis ? `$H${axis.toUpperCase()}` : '$H';
    return this.sendCommand(cmd, { timeoutMs: 30000 });
  }

  async setOrigin(includeZ = false) {
    return this.sendCommand(includeZ ? 'G92 X0 Y0 Z0' : 'G92 X0 Y0');
  }

  async jog({ dx = 0, dy = 0, dz = 0, feed = 5000, useJogCmd = true } = {}) {
    const parts = [];
    if (dx) parts.push(`X${Number(dx.toFixed(3))}`);
    if (dy) parts.push(`Y${Number(dy.toFixed(3))}`);
    if (dz) parts.push(`Z${Number(dz.toFixed(3))}`);
    if (parts.length === 0) return;

    // Grbl_ESP32 XY 推荐 $J=G21G91；Z 轴使用 G21G91 兼容所有固件
    const prefix = useJogCmd && !dz ? '$J=G21G91' : 'G21G91';
    const cmd = `${prefix} ${parts.join(' ')} F${Math.round(feed)}`;
    return this.sendCommand(cmd, { timeoutMs: 4000 });
  }

  _jobSnapshot(extra = {}) {
    return {
      running: this._jobRunning,
      paused: this._jobPaused,
      ...extra,
    };
  }

  _abortActiveJob(reason) {
    this._jobAborted = true;
    this._jobPaused = false;
    while (this._jobPauseResolvers.length > 0) {
      const fn = this._jobPauseResolvers.shift();
      fn();
    }
    if (this._streamAbortReject) {
      this._streamAbortReject(new Error(reason));
      this._streamAbortReject = null;
    }
    this._streamHandler = null;
    if (this._jobRunning) {
      this._jobRunning = false;
      this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot({ aborted: true, reason }) }));
    }
  }

  async _waitWhilePaused() {
    while (this._jobPaused && !this._jobAborted) {
      await new Promise((resolve) => this._jobPauseResolvers.push(resolve));
    }
    if (this._jobAborted) {
      throw new Error('任务已停止');
    }
  }

  /**
   * 运行 G-code 流控作业（支持 128 字节 RX 字符计数缓冲 & 逐条 ok 确认）。
   */
  async runJob(lines, { onProgress } = {}) {
    if (!this.isConnected) throw new Error('设备未连接');
    if (this._jobRunning) throw new Error('当前已有任务正在运行');

    const check = validateGcodeLines(lines);
    if (!check.valid) {
      throw new Error(`G-code 预检失败（第 ${check.index + 1} 行 ${check.line}）：${check.reason}`);
    }

    const queue = lines
      .map((l) => String(l ?? '').trim())
      .filter((l) => l.length > 0 && !l.startsWith(';'));

    this._jobRunning = true;
    this._jobPaused = false;
    this._jobAborted = false;
    this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot({ sent: 0, total: queue.length }) }));

    try {
      // Wi-Fi 在 WebSocket 长连接就绪时可走 buffered 流控；纯 HTTP Wi-Fi 或 BLE 蓝牙走 sequential_ack 保稳
      const wifiHasWs =
        this.transport?.id === 'wifi' &&
        this.transport?.ws &&
        this.transport.ws.readyState === 1;
      const effectiveMode =
        this.transport?.id === 'bluetooth' || (this.transport?.id === 'wifi' && !wifiHasWs)
          ? 'sequential_ack'
          : this.sendMode || 'buffered';

      if (effectiveMode === 'sequential_ack') {
        for (let i = 0; i < queue.length; i++) {
          await this._waitWhilePaused();
          await this.sendCommand(queue[i], { timeoutMs: 20000 });
          const progress = { sent: i + 1, acked: i + 1, total: queue.length };
          onProgress?.(progress);
          this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot(progress) }));
        }
      } else {
        await this._runBuffered(queue, onProgress);
      }

      await this.waitForIdle(30000);
      this.dispatchEvent(new CustomEvent('jobdone', { detail: { total: queue.length } }));
    } finally {
      this._streamHandler = null;
      this._streamAbortReject = null;
      this._jobRunning = false;
      this._jobPaused = false;
      this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot() }));
    }
  }

  async _runBuffered(queue, onProgress) {
    const RX_LIMIT = this.rxBufferSize - 1; // 127
    const cLine = [];
    let bufferUsed = 0;
    let acked = 0;
    let notifyAck = null;

    await new Promise((resolve, reject) => {
      let streamError = null;
      this._streamAbortReject = reject;

      this._streamHandler = (line) => {
        const low = line.toLowerCase();
        if (low === 'ok') {
          const popped = cLine.shift() || 0;
          bufferUsed = Math.max(0, bufferUsed - popped);
          acked++;
          if (notifyAck) {
            const fn = notifyAck;
            notifyAck = null;
            fn();
          }
        } else if (low.startsWith('error:') || line.toUpperCase().startsWith('ALARM:')) {
          streamError = this._buildGrblError(line);
          if (notifyAck) {
            const fn = notifyAck;
            notifyAck = null;
            fn();
          }
        }
      };

      const waitAckOrSpace = () =>
        new Promise((res) => {
          notifyAck = res;
        });

      (async () => {
        try {
          for (let i = 0; i < queue.length; i++) {
            await this._waitWhilePaused();
            if (streamError) throw streamError;

            const cmd = queue[i];
            const byteLen = new TextEncoder().encode(`${cmd}\n`).length;

            while (bufferUsed + byteLen > RX_LIMIT) {
              if (this._jobAborted) throw new Error('任务已停止');
              if (streamError) throw streamError;
              await waitAckOrSpace();
              if (streamError) throw streamError;
            }

            cLine.push(byteLen);
            bufferUsed += byteLen;
            await this.transport.writeLine(cmd);

            const progress = { sent: i + 1, acked, total: queue.length };
            onProgress?.(progress);
            this.dispatchEvent(new CustomEvent('jobstate', { detail: this._jobSnapshot(progress) }));
          }

          // 等待剩余 ok 回执
          const drainDeadline = Date.now() + 25000;
          while (cLine.length > 0) {
            if (this._jobAborted) throw new Error('任务已停止');
            if (streamError) throw streamError;
            if (Date.now() > drainDeadline) {
              throw new Error('等待控制板剩余回执超时');
            }
            await Promise.race([
              waitAckOrSpace(),
              new Promise((r) => setTimeout(r, 250)),
            ]);
          }
          if (streamError) throw streamError;

          onProgress?.({ sent: queue.length, acked: queue.length, total: queue.length });
          resolve();
        } catch (err) {
          reject(err);
        }
      })();
    });
  }

  async waitForIdle(timeoutMs = 30000) {
    if (!this.isConnected) return;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this._jobAborted) {
      await this.queryStatus();
      if (this.status.state === 'Idle') return true;
      if (this.status.state === 'Alarm') {
        throw new Error('设备处于报警 (Alarm) 状态');
      }
      await new Promise((r) => setTimeout(r, 140));
    }
    if (this._jobAborted) throw new Error('等待停止时任务被中断');
    return false;
  }

  /**
   * 读取固件参数（先 $$，再尝试 $S 获取 Grbl_ESP32 扩展参数）。
   */
  async readSettings() {
    const map = new Map();
    const parseLines = (lines) => {
      for (const raw of lines) {
        const eqIdx = raw.indexOf('=');
        if (!raw.startsWith('$') || eqIdx <= 1) continue;
        const key = raw.slice(0, eqIdx).trim();
        let val = raw.slice(eqIdx + 1).trim();
        let inlineComment = '';
        const parenIdx = val.indexOf('(');
        if (parenIdx !== -1) {
          inlineComment = val.slice(parenIdx + 1).replace(/\)$/, '').trim();
          val = val.slice(0, parenIdx).trim();
        }
        map.set(key, {
          key,
          value: val,
          description: GRBL_SETTING_DESCRIPTIONS[key] || inlineComment || '',
        });
      }
    };

    const grblLines = await this.sendCommand('$$', { timeoutMs: 5000 });
    parseLines(grblLines);

    try {
      const espLines = await this.sendCommand('$S', { timeoutMs: 4000 });
      parseLines(espLines);
    } catch {
      // 普通 Grbl 无 $S 指令，忽略即可
    }

    return Array.from(map.values());
  }

  async writeSettings(changedMap) {
    const entries = Object.entries(changedMap || {});
    for (const [key, value] of entries) {
      await this.sendCommand(`${key}=${value}`, { timeoutMs: 4000 });
    }
  }
}
