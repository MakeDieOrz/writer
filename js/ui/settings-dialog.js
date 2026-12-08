/**
 * 原生 <dialog> 弹窗管理器：
 * 1) 固件参数读取与修改 ($$ / $S / $RST=*)
 * 2) ESP32 Wi-Fi 配网 ([ESP410]/[ESP100]~[ESP140]) 与 SD 卡文件管理 (/upload, [ESP200], [ESP220])
 * 3) G-code 检视、复制、下载、外部 .gcode 导入预览
 */

export function enableLightDismiss(dialog) {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
}

export class FirmwareDialogController {
  constructor(dialog, controller, onToast) {
    this.dialog = dialog;
    this.controller = controller;
    this.onToast = onToast;
    this._rows = [];
    this._original = new Map();

    this.tbody = dialog.querySelector('#fw-table-body');
    this.searchInput = dialog.querySelector('#fw-search');
    this.statusEl = dialog.querySelector('#fw-status');
    this.readBtn = dialog.querySelector('#fw-read-btn');
    this.saveBtn = dialog.querySelector('#fw-save-btn');
    this.resetBtn = dialog.querySelector('#fw-reset-btn');
    this.closeBtn = dialog.querySelector('#fw-close-btn');

    enableLightDismiss(dialog);
    this._bind();
  }

  _bind() {
    this.closeBtn.addEventListener('click', () => this.dialog.close());
    this.searchInput.addEventListener('input', () => this._renderTable());
    this.readBtn.addEventListener('click', () => this.refresh());

    this.saveBtn.addEventListener('click', async () => {
      const changed = {};
      for (const row of this._rows) {
        if (this._original.get(row.key) !== row.value) {
          changed[row.key] = row.value;
        }
      }
      const keys = Object.keys(changed);
      if (keys.length === 0) {
        this.onToast('没有检测到修改的参数', 'info');
        return;
      }
      this.saveBtn.disabled = true;
      this.statusEl.textContent = `正在写入 ${keys.length} 项参数...`;
      try {
        await this.controller.writeSettings(changed);
        for (const [k, v] of Object.entries(changed)) {
          this._original.set(k, v);
        }
        this._renderTable();
        this.statusEl.textContent = `已保存 ${keys.length} 项参数`;
        this.onToast(`已写入 ${keys.length} 项固件参数`, 'success');
      } catch (err) {
        this.statusEl.textContent = `写入失败：${err.message}`;
        this.onToast(err.message, 'error');
      } finally {
        this.saveBtn.disabled = false;
      }
    });

    this.resetBtn.addEventListener('click', async () => {
      if (!this.controller.isConnected) return;
      const ok = window.confirm(
        '确认发送 $RST=* 将控制板固件恢复为出厂默认参数吗？\n（步数、最大速度、Wi-Fi 等配置都会重置）'
      );
      if (!ok) return;
      try {
        await this.controller.sendCommand('$RST=*', { timeoutMs: 5000 });
        this.onToast('已发送恢复默认指令 $RST=*', 'success');
        await this.refresh();
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });
  }

  async open() {
    this.dialog.showModal();
    if (this.controller.isConnected) {
      await this.refresh();
    } else {
      this.statusEl.textContent = '请先连接设备（可使用内置模拟器体验）';
      this.tbody.innerHTML = '<tr><td colspan="3" class="muted-cell">设备未连接</td></tr>';
    }
  }

  async refresh() {
    if (!this.controller.isConnected) {
      this.onToast('请先连接设备', 'warning');
      return;
    }
    this.readBtn.disabled = true;
    this.statusEl.textContent = '正在读取 $$ 与 $S 参数...';
    try {
      const list = await this.controller.readSettings();
      this._rows = list.map((item) => ({ ...item }));
      this._original = new Map(list.map((item) => [item.key, item.value]));
      this._renderTable();
      this.statusEl.textContent = `共读取 ${list.length} 项参数`;
    } catch (err) {
      this.statusEl.textContent = `读取失败：${err.message}`;
      this.onToast(err.message, 'error');
    } finally {
      this.readBtn.disabled = false;
    }
  }

  _renderTable() {
    const q = this.searchInput.value.trim().toLowerCase();
    const filtered = this._rows.filter(
      (r) =>
        !q ||
        r.key.toLowerCase().includes(q) ||
        r.value.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      this.tbody.innerHTML = '<tr><td colspan="3" class="muted-cell">无匹配参数</td></tr>';
      return;
    }

    const SPEED_KEYS = new Set([
      '$11',
      '$110',
      '$111',
      '$112',
      '$120',
      '$121',
      '$122',
      '$X/MaxRate',
      '$Y/MaxRate',
      '$Z/MaxRate',
      '$X/Acceleration',
      '$Y/Acceleration',
      '$Z/Acceleration',
    ]);
    this.tbody.innerHTML = '';
    for (const row of filtered) {
      const tr = document.createElement('tr');
      const dirty = this._original.get(row.key) !== row.value;
      if (dirty) tr.classList.add('dirty-row');

      const tdKey = document.createElement('td');
      tdKey.className = 'mono';
      tdKey.textContent = row.key;

      const tdVal = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'table-input mono';
      input.value = row.value;
      input.addEventListener('input', () => {
        row.value = input.value;
        tr.classList.toggle('dirty-row', this._original.get(row.key) !== row.value);
      });
      tdVal.appendChild(input);

      const tdDesc = document.createElement('td');
      tdDesc.textContent = `${row.description || '—'}${SPEED_KEYS.has(row.key) ? ' ⚡提速关键' : ''}`;

      tr.append(tdKey, tdVal, tdDesc);
      this.tbody.appendChild(tr);
    }
  }
}

export class Esp32DialogController {
  constructor(dialog, controller, getWifiTransport, getCurrentGcode, onToast) {
    this.dialog = dialog;
    this.controller = controller;
    this.getWifiTransport = getWifiTransport;
    this.getCurrentGcode = getCurrentGcode;
    this.onToast = onToast;
    this.sdPath = '/';

    enableLightDismiss(dialog);
    this._bind();
  }

  _bind() {
    this.dialog.querySelector('#esp-close-btn').addEventListener('click', () => this.dialog.close());

    // Tab 切换（同步 ARIA 选中态）
    const tabs = this.dialog.querySelectorAll('[data-esp-tab]');
    const panels = this.dialog.querySelectorAll('[data-esp-panel]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.espTab;
        tabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
          t.tabIndex = active ? 0 : -1;
        });
        panels.forEach((p) => p.classList.toggle('hidden', p.dataset.espPanel !== target));
      });
    });

    // 扫描 Wi-Fi ([ESP410])
    const apSelect = this.dialog.querySelector('#esp-ap-list');
    const ssidInput = this.dialog.querySelector('#esp-sta-ssid');
    apSelect.addEventListener('change', () => {
      if (apSelect.value) ssidInput.value = apSelect.value;
    });

    this.dialog.querySelector('#esp-scan-wifi-btn').addEventListener('click', async () => {
      if (!this.controller.isConnected) {
        this.onToast('请先通过串口或模拟器连接控制板', 'warning');
        return;
      }
      try {
        const lines = await this.controller.sendCommand('[ESP410]', { timeoutMs: 8000 });
        const jsonLine = lines.find((l) => l.includes('AP_LIST')) || lines.join('');
        const parsed = JSON.parse(jsonLine);
        const list = parsed.AP_LIST || [];
        apSelect.innerHTML = '';
        if (list.length === 0) {
          apSelect.innerHTML = '<option value="">未扫描到 Wi-Fi 热点</option>';
          return;
        }
        for (const ap of list) {
          const opt = document.createElement('option');
          opt.value = ap.SSID;
          opt.textContent = `${ap.SSID} (${ap.SIGNAL || '?'}%)`;
          apSelect.appendChild(opt);
        }
        ssidInput.value = list[0].SSID;
        this.onToast(`扫描到 ${list.length} 个 Wi-Fi 热点`, 'success');
      } catch (err) {
        this.onToast(`扫描失败：${err.message}`, 'error');
      }
    });

    // 应用 STA 配网
    this.dialog.querySelector('#esp-apply-sta-btn').addEventListener('click', async () => {
      if (!this.controller.isConnected) return this.onToast('设备未连接', 'warning');
      const ssid = ssidInput.value.trim();
      const pwd = this.dialog.querySelector('#esp-sta-pwd').value;
      if (!ssid) return this.onToast('请输入目标 Wi-Fi 名称', 'warning');
      try {
        await this.controller.sendCommand(`[ESP100]${ssid}`);
        await this.controller.sendCommand(`[ESP101]${pwd}`);
        await this.controller.sendCommand('[ESP131]23');
        const res = await this.controller.sendCommand('[ESP110]STA', { timeoutMs: 10000 });
        await this.controller.sendCommand('[ESP115]ON');
        const ipInfo = await this.controller.sendCommand('[ESP111]').catch(() => []);
        this.dialog.querySelector('#esp-ip-result').textContent = [...res, ...ipInfo].join(' | ');
        this.onToast('STA 配网命令已下发', 'success');
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });

    // 应用 AP 热点模式
    this.dialog.querySelector('#esp-apply-ap-btn')?.addEventListener('click', async () => {
      if (!this.controller.isConnected) return this.onToast('设备未连接', 'warning');
      const apSsid = this.dialog.querySelector('#esp-ap-ssid')?.value.trim();
      const apPwd = this.dialog.querySelector('#esp-ap-pwd')?.value ?? '';
      if (!apSsid) return this.onToast('请输入 AP 热点名称', 'warning');
      try {
        await this.controller.sendCommand(`[ESP105]${apSsid}`);
        if (apPwd) await this.controller.sendCommand(`[ESP106]${apPwd}`);
        const res = await this.controller.sendCommand('[ESP110]AP', { timeoutMs: 8000 });
        await this.controller.sendCommand('[ESP115]ON');
        this.dialog.querySelector('#esp-ip-result').textContent = [...res, 'AP IP 默认 192.168.0.1 / 192.168.4.1'].join(' | ');
        this.onToast('AP 热点模式已启用', 'success');
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });

    // 应用蓝牙模式
    this.dialog.querySelector('#esp-apply-bt-btn').addEventListener('click', async () => {
      if (!this.controller.isConnected) return this.onToast('设备未连接', 'warning');
      const btName = this.dialog.querySelector('#esp-bt-name').value.trim();
      if (!btName) return this.onToast('请输入蓝牙名称', 'warning');
      try {
        await this.controller.sendCommand(`[ESP140]${btName}`);
        const res = await this.controller.sendCommand('[ESP110]BT', { timeoutMs: 6000 });
        await this.controller.sendCommand('[ESP115]ON');
        this.dialog.querySelector('#esp-ip-result').textContent = res.join(' | ');
        this.onToast('ESP32 蓝牙模式已开启', 'success');
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });

    // 查询当前 IP 并支持一键填入顶部 Wi-Fi Host
    this.dialog.querySelector('#esp-query-ip-btn').addEventListener('click', async () => {
      if (!this.controller.isConnected) return this.onToast('设备未连接', 'warning');
      try {
        const res = await this.controller.sendCommand('[ESP111]');
        const joined = res.join(' ') || '无返回';
        this.dialog.querySelector('#esp-ip-result').textContent = joined;
        const m = joined.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
        const hostEl = document.getElementById('wifi-host');
        if (m && hostEl) {
          hostEl.value = m[1];
          hostEl.dispatchEvent(new Event('input', { bubbles: true }));
          this.onToast(`已识别并填入 IP：${m[1]}`, 'success');
        }
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });

    // SD 卡控制 ([ESP200] & HTTP /upload)
    this.dialog.querySelector('#sd-check-btn').addEventListener('click', async () => {
      if (!this.controller.isConnected) return this.onToast('设备未连接', 'warning');
      try {
        const lines = await this.controller.sendCommand('[ESP200]');
        const msg = lines.join(' ');
        this.dialog.querySelector('#sd-status').textContent = msg || '已响应';
        this.onToast(msg.includes('SD card detected') ? '检测到 SD 卡' : msg, 'info');
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });

    this.dialog.querySelector('#sd-refresh-btn').addEventListener('click', () => this.refreshSdList());

    this.dialog.querySelector('#sd-upload-page-btn').addEventListener('click', async () => {
      const wifi = this.getWifiTransport();
      if (!wifi?.connected) {
        return this.onToast('SD 卡 HTTP 上传需要先以 Wi-Fi 模式连接控制板', 'warning');
      }
      const { text, pageIndex } = this.getCurrentGcode();
      const fileName = `page_${pageIndex + 1}.gcode`;
      try {
        await wifi.uploadSdFile('/makedie_task/', fileName, text);
        this.onToast(`已上传 /makedie_task/${fileName} 到 SD 卡`, 'success');
        this.sdPath = '/makedie_task';
        await this.refreshSdList();
      } catch (err) {
        this.onToast(err.message, 'error');
      }
    });
  }

  async refreshSdList() {
    const wifi = this.getWifiTransport();
    const listEl = this.dialog.querySelector('#sd-file-list');
    const statusEl = this.dialog.querySelector('#sd-status');
    if (!wifi?.connected) {
      statusEl.textContent = 'SD 卡文件列表需通过 Wi-Fi (HTTP /upload) 连接后读取';
      return;
    }
    try {
      const data = await wifi.listSdFiles(this.sdPath);
      statusEl.textContent = `路径: ${data.path || this.sdPath} | 已用 ${data.used || '-'} / 总计 ${data.total || '-'}`;
      listEl.innerHTML = '';

      if (this.sdPath !== '/') {
        const backLi = document.createElement('li');
        backLi.className = 'sd-item';
        backLi.innerHTML = '<span>📁 返回上级目录</span>';
        backLi.addEventListener('click', () => {
          const segs = this.sdPath.split('/').filter(Boolean);
          segs.pop();
          this.sdPath = '/' + segs.join('/');
          this.refreshSdList();
        });
        listEl.appendChild(backLi);
      }

      for (const f of data.files || []) {
        const isDir = String(f.size) === '-1';
        const li = document.createElement('li');
        li.className = 'sd-item';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = `${isDir ? '📁' : '📄'} ${f.name} ${isDir ? '' : `(${f.size})`}`;
        if (isDir) {
          nameSpan.style.cursor = 'pointer';
          nameSpan.addEventListener('click', () => {
            this.sdPath = this.sdPath === '/' ? `/${f.name}` : `${this.sdPath}/${f.name}`;
            this.refreshSdList();
          });
        }

        const actions = document.createElement('div');
        actions.className = 'sd-actions';

        if (!isDir) {
          const runBtn = document.createElement('button');
          runBtn.type = 'button';
          runBtn.className = 'btn btn-xs btn-primary';
          runBtn.textContent = '脱机执行';
          runBtn.addEventListener('click', async () => {
            const fullPath = this.sdPath === '/' ? `/${f.name}` : `${this.sdPath}/${f.name}`;
            try {
              await wifi.runSdFile(fullPath);
              this.onToast(`已触发脱机运行 ${fullPath}`, 'success');
            } catch (err) {
              this.onToast(err.message, 'error');
            }
          });
          actions.appendChild(runBtn);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-xs btn-ghost';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', async () => {
          if (!window.confirm(`确认删除 ${f.name}？`)) return;
          try {
            await wifi.deleteSdEntry(this.sdPath, f.name, isDir);
            await this.refreshSdList();
          } catch (err) {
            this.onToast(err.message, 'error');
          }
        });
        actions.appendChild(delBtn);

        li.append(nameSpan, actions);
        listEl.appendChild(li);
      }
    } catch (err) {
      statusEl.textContent = err.message;
      this.onToast(err.message, 'error');
    }
  }

  open() {
    this.dialog.showModal();
  }
}

export class GcodeDialogController {
  constructor(dialog, onToast, getAllPagesGcode = null) {
    this.dialog = dialog;
    this.onToast = onToast;
    this.getAllPagesGcode = getAllPagesGcode;
    this._gcodeText = '';
    this._fileName = 'writing.gcode';

    this.metaEl = dialog.querySelector('#gcode-meta');
    this.preEl = dialog.querySelector('#gcode-preview-text');
    this.downloadAllBtn = dialog.querySelector('#gcode-download-all-btn');

    enableLightDismiss(dialog);

    dialog.querySelector('#gcode-close-btn').addEventListener('click', () => dialog.close());
    dialog.querySelector('#gcode-copy-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this._gcodeText);
        this.onToast('G-code 已复制到剪贴板', 'success');
      } catch {
        this.onToast('复制失败，请手动全选复制', 'warning');
      }
    });
    dialog.querySelector('#gcode-download-btn').addEventListener('click', () => {
      this._triggerDownload(this._fileName, this._gcodeText);
    });
    this.downloadAllBtn?.addEventListener('click', () => {
      const pagesList = this.getAllPagesGcode?.() || [];
      if (pagesList.length <= 1) return;
      const combined = pagesList
        .map(
          (g, idx) =>
            `; === 第 ${idx + 1} / ${pagesList.length} 页 ===\n${g.text}\n${
              idx < pagesList.length - 1 ? 'M0 ; 请更换下一页纸张\n' : ''
            }`
        )
        .join('\n');
      this._triggerDownload(`all_${pagesList.length}_pages.gcode`, combined);
      this.onToast(`已打包导出全部 ${pagesList.length} 页 G-code`, 'success');
    });
  }

  _triggerDownload(fileName, content) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  open(gcodeResult, pageIndex, totalPages = 1) {
    this._gcodeText = gcodeResult.text || '';
    this._fileName = `page_${pageIndex + 1}.gcode`;
    const st = gcodeResult.stats || {};
    this.metaEl.textContent = `第 ${pageIndex + 1}/${Math.max(1, totalPages)} 页 | ${st.lineCount || 0} 行 | 落笔 ${st.penDownCount ?? st.strokeCount ?? 0} 次 | 书写 ${st.drawDistanceMm || 0} mm | 空驶 ${st.travelDistanceMm || 0} mm | 预计 ${st.estimatedSeconds || 0} 秒`;
    if (this.downloadAllBtn) {
      this.downloadAllBtn.classList.toggle('hidden', totalPages <= 1);
      this.downloadAllBtn.textContent = `打包下载全部 (${totalPages}页)`;
    }
    // 防止百万行渲染卡死 DOM：超过 4000 行截断显示提示
    const lines = gcodeResult.lines || [];
    if (lines.length > 4000) {
      this.preEl.textContent =
        lines.slice(0, 4000).join('\n') + `\n\n...（共 ${lines.length} 行，预览截断，点击“下载 .gcode”获取全部）`;
    } else {
      this.preEl.textContent = this._gcodeText;
    }
    this.dialog.showModal();
  }
}
