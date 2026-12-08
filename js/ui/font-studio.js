import { PRESET_GITHUB_FONT_REPOS } from '../fonts/font-library.js';
import { enableLightDismiss } from './settings-dialog.js';

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerDownloadText(filename, content, mime = 'image/svg+xml;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

/**
 * 字体库管理弹窗：
 * 1) 全部字体可视化预览卡片（支持筛选、搜索、实时样张试写、设为全局默认 / 应用到当前文本框）
 * 2) 本地字体文件 / 整个文件夹离线导入（IndexedDB 持久化缓存）
 * 3) GitHub Raw 直链添加与公开 GitHub 仓库字体目录懒加载扫描
 */
export class FontStudioDialog {
  constructor(dialog, fontLibrary, callbacks = {}) {
    this.dialog = dialog;
    this.fontLibrary = fontLibrary;
    this.callbacks = callbacks;

    this._activeTab = 'all';
    this._activeFilter = 'all';
    this._searchQuery = '';
    this._sampleText = '张三 · 签名笔迹测试 2026';
    this._scannedItems = [];
    this._scanFilterText = '';
    this._selectedScanUrls = new Set();
    this._activePresetId = '';

    enableLightDismiss(dialog);
    this._bind();
    this._renderPresetRepos();
  }

  open(initialTab = 'all') {
    this.switchTab(initialTab);
    this._renderCards();
    this._updateLocalStats();
    this.dialog.showModal();
  }

  switchTab(tabName) {
    this._activeTab = tabName;
    this.dialog.querySelectorAll('[data-fs-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fsTab === tabName);
    });
    this.dialog.querySelectorAll('[data-fs-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.fsPanel !== tabName);
    });
  }

  _bind() {
    this.dialog.querySelector('#fs-close-btn').addEventListener('click', () => this.dialog.close());

    this.dialog.querySelectorAll('[data-fs-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.fsTab);
        if (btn.dataset.fsTab === 'all') this._renderCards();
        if (btn.dataset.fsTab === 'local') this._updateLocalStats();
      });
    });

    this.dialog.querySelectorAll('[data-fs-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._activeFilter = btn.dataset.fsFilter;
        this.dialog.querySelectorAll('[data-fs-filter]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this._renderCards();
      });
    });

    this.dialog.querySelector('#fs-search').addEventListener('input', (e) => {
      this._searchQuery = e.target.value.trim().toLowerCase();
      this._renderCards();
    });

    this.dialog.querySelector('#fs-sample-input').addEventListener('input', (e) => {
      this._sampleText = e.target.value || '张三 · 签名笔迹测试';
      this._renderCards();
    });

    // ---- 本地文件 & 文件夹导入 ----
    const handleLocalFiles = async (fileList) => {
      if (!fileList || fileList.length === 0) return;
      const statusEl = this.dialog.querySelector('#fs-local-status');
      const quickBar = this.dialog.querySelector('#fs-gfont-quick-bar');
      statusEl.textContent = '正在校验、解析并写入本地 IndexedDB...';
      const res = await this.fontLibrary.importLocalFiles(fileList, (done, total, name) => {
        statusEl.textContent = `正在导入 (${done}/${total})：${name}`;
      });
      if (res.totalMatched === 0) {
        statusEl.textContent = '未检测到 .gfont / .ttf / .otf / .woff / .woff2 / .svg / .json 字体文件';
        if (quickBar) quickBar.classList.add('hidden');
        this.callbacks.onToast?.('未检测到可用字体文件', 'warning');
        return;
      }
      if (res.imported.length === 0 && res.failed.length > 0) {
        const firstErr = res.failed[0].error || '文件格式不受支持';
        statusEl.textContent = `导入失败：${res.failed[0].file} — ${firstErr}`;
        if (quickBar) quickBar.classList.add('hidden');
        this.callbacks.onToast?.(`导入失败：${firstErr}`, 'error');
        return;
      }
      const errNote = res.failed.length > 0 ? `，跳过 ${res.failed.length} 个无效文件（${res.failed[0].error}）` : '';
      statusEl.textContent = `已导入 ${res.imported.length} 款字体并离线缓存到浏览器${errNote}`;
      this._renderGfontQuickBar(res.imported);
      this._updateLocalStats();
      this._renderCards();
      this.callbacks.onLibraryChanged?.();
      this.callbacks.onToast?.(`成功离线导入 ${res.imported.length} 款字体`, 'success');
    };

    this.dialog.querySelector('#fs-gfont-files-input')?.addEventListener('change', (e) => {
      handleLocalFiles(e.target.files);
      e.target.value = '';
    });

    this.dialog.querySelector('#fs-local-files-input').addEventListener('change', (e) => {
      handleLocalFiles(e.target.files);
      e.target.value = '';
    });

    this.dialog.querySelector('#fs-local-dir-input').addEventListener('change', (e) => {
      handleLocalFiles(e.target.files);
      e.target.value = '';
    });

    const dropzone = this.dialog.querySelector('#fs-dropzone');
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer?.files?.length) {
        handleLocalFiles(e.dataTransfer.files);
      }
    });

    this.dialog.querySelector('#fs-clear-cache-btn').addEventListener('click', async () => {
      await this.fontLibrary.clearAllCustomBinaryCaches();
      this._updateLocalStats();
      this._renderCards();
      this.callbacks.onLibraryChanged?.();
      this.callbacks.onToast?.('已清空远程字体本地二进制缓存', 'info');
    });

    // ---- GitHub URL 添加 & 仓库扫描 ----
    const addRemoteUrl = async (preload) => {
      const urlInput = this.dialog.querySelector('#fs-url-input');
      const nameInput = this.dialog.querySelector('#fs-url-name');
      const url = urlInput.value.trim();
      if (!url) return this.callbacks.onToast?.('请输入 GitHub Raw / CDN 字体链接', 'warning');
      try {
        if (preload) {
          this.callbacks.onToast?.('正在下载并缓存远程字体...', 'info');
        }
        const entry = await this.fontLibrary.addRemoteFontUrl(url, nameInput.value, { preload });
        urlInput.value = '';
        nameInput.value = '';
        this._renderCards();
        this.callbacks.onLibraryChanged?.();
        this.callbacks.onToast?.(
          preload ? `已下载并启用字体「${entry.name}」` : `已添加「${entry.name}」到远程字库（按需懒加载）`,
          'success'
        );
      } catch (err) {
        this.callbacks.onToast?.(err.message, 'error');
      }
    };

    this.dialog.querySelector('#fs-url-add-btn').addEventListener('click', () => addRemoteUrl(false));
    this.dialog.querySelector('#fs-url-preload-btn').addEventListener('click', () => addRemoteUrl(true));

    this.dialog.querySelector('#fs-scan-filter').addEventListener('input', (e) => {
      this._scanFilterText = e.target.value.trim().toLowerCase();
      this._renderScanResults();
    });

    this.dialog.querySelector('#fs-repo-scan-btn').addEventListener('click', () => {
      this._activePresetId = '';
      this._renderPresetRepos();
      this._runRepoScan('');
    });

    this.dialog.querySelector('#fs-scan-select-all-btn').addEventListener('click', () => {
      const existingUrls = new Set(this.fontLibrary.getCustomFonts().map((f) => f.rawUrl));
      for (const item of this._getFilteredScanItems()) {
        if (!existingUrls.has(item.rawUrl)) {
          this._selectedScanUrls.add(item.rawUrl);
        }
      }
      this._renderScanResults();
    });

    this.dialog.querySelector('#fs-scan-clear-sel-btn').addEventListener('click', () => {
      this._selectedScanUrls.clear();
      this._renderScanResults();
    });

    this.dialog.querySelector('#fs-scan-import-selected-btn').addEventListener('click', async () => {
      const existingUrls = new Set(this.fontLibrary.getCustomFonts().map((f) => f.rawUrl));
      const chosen = this._scannedItems.filter(
        (it) => this._selectedScanUrls.has(it.rawUrl) && !existingUrls.has(it.rawUrl)
      );
      if (chosen.length === 0) return;

      const importBtn = this.dialog.querySelector('#fs-scan-import-selected-btn');
      const statusEl = this.dialog.querySelector('#fs-repo-status');
      const preload = Boolean(this.dialog.querySelector('#fs-scan-preload-check')?.checked);

      importBtn.disabled = true;
      const added = this.fontLibrary.addScannedRemoteFonts(chosen);
      this._selectedScanUrls.clear();
      this._renderCards();
      this._renderScanResults();
      this.callbacks.onLibraryChanged?.();

      if (preload && added.length > 0) {
        let okCount = 0;
        let failCount = 0;
        for (let i = 0; i < added.length; i++) {
          const entry = added[i];
          statusEl.textContent = `正在下载并缓存 (${i + 1}/${added.length})：${entry.name}...`;
          try {
            await this.fontLibrary.ensureFontReady(entry.id, this._sampleText);
            okCount++;
          } catch {
            failCount++;
          }
        }
        this._renderCards();
        this._renderScanResults();
        this.callbacks.onLibraryChanged?.();
        const failNote = failCount > 0 ? `，${failCount} 款下载失败（可在“全部字体预览”重试）` : '';
        statusEl.textContent = `已导入 ${added.length} 款字体，其中 ${okCount} 款已缓存到浏览器离线可用${failNote}`;
        this.callbacks.onToast?.(`已导入并缓存 ${okCount}/${added.length} 款字体`, okCount > 0 ? 'success' : 'warning');
      } else {
        statusEl.textContent = `已将所选 ${added.length} 款字体加入字库目录（使用或点击“加载预览”时再按需下载）`;
        this.callbacks.onToast?.(`已导入所选 ${added.length} 款远程字体`, 'success');
      }
    });
  }

  _renderPresetRepos() {
    const grid = this.dialog.querySelector('#fs-preset-repos');
    if (!grid) return;
    grid.innerHTML = '';

    for (const preset of PRESET_GITHUB_FONT_REPOS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.presetId = preset.id;
      btn.dataset.ghRepo = preset.repo;
      btn.className = `preset-repo-btn${this._activePresetId === preset.id ? ' active' : ''}`;

      const head = document.createElement('div');
      head.className = 'preset-repo-head';
      const title = document.createElement('span');
      title.textContent = preset.label;
      const badge = document.createElement('span');
      badge.className = `mini-pill ${preset.jsdelivrSupported ? 'pill-ok' : ''}`;
      badge.textContent = preset.badge;
      head.append(title, badge);

      const desc = document.createElement('div');
      desc.className = 'preset-repo-desc';
      desc.textContent = preset.desc;

      btn.append(head, desc);
      btn.addEventListener('click', () => {
        this._activePresetId = preset.id;
        this._renderPresetRepos();
        this.dialog.querySelector('#fs-repo-input').value = preset.subDir
          ? `${preset.repo}/${preset.subDir}`
          : preset.repo;
        this.dialog.querySelector('#fs-repo-branch').value = preset.branch || '';
        this.dialog.querySelector('#fs-scan-filter').value = '';
        this._scanFilterText = '';
        this._runRepoScan(preset.id);
      });
      grid.appendChild(btn);
    }
  }

  async _runRepoScan(presetId = '') {
    const repoInput = this.dialog.querySelector('#fs-repo-input').value.trim();
    const branch = this.dialog.querySelector('#fs-repo-branch').value.trim();
    const token = this.dialog.querySelector('#fs-repo-token').value.trim();
    const forceLiveApi = Boolean(this.dialog.querySelector('#fs-repo-force-api')?.checked);
    const statusEl = this.dialog.querySelector('#fs-repo-status');
    const scanBtn = this.dialog.querySelector('#fs-repo-scan-btn');

    if (!repoInput) {
      this.callbacks.onToast?.('请输入 GitHub 仓库地址或 owner/repo，或点击上方预置仓库', 'warning');
      return;
    }

    scanBtn.disabled = true;
    statusEl.textContent = '正在扫描仓库字体清单（不下载大字体文件）...';
    try {
      const res = await this.fontLibrary.scanGitHubRepo(repoInput, {
        branch,
        token,
        presetId,
        forceLiveApi,
      });
      this._scannedItems = res.items || [];
      this._selectedScanUrls.clear();
      if (res.source === 'jsdelivr') {
        statusEl.textContent = `已通过 jsDelivr 实时扫描 ${res.repo}@${res.branch}，共 ${this._scannedItems.length} 个字体文件 — 请勾选需要导入的字体`;
      } else if (res.source === 'github_api') {
        statusEl.textContent = `已通过 GitHub API 实时扫描 ${res.repo}@${res.branch}，共 ${this._scannedItems.length} 个字体文件 — 请勾选需要导入的字体`;
      } else {
        statusEl.textContent = `已加载预置 Raw 清单 ${res.repo}@${res.branch}（共 ${this._scannedItems.length} 款已校验 .ttf/.otf 直链，可勾选导入或填 Token 实时扫描）`;
      }
      this._renderScanResults();
    } catch (err) {
      this._scannedItems = [];
      this._selectedScanUrls.clear();
      this._renderScanResults();
      statusEl.textContent = `扫描失败：${err.message}`;
      this.callbacks.onToast?.(err.message, 'error');
    } finally {
      scanBtn.disabled = false;
    }
  }

  _updateLocalStats() {
    const st = this.fontLibrary.getStats();
    const el = this.dialog.querySelector('#fs-local-status');
    if (el && !el.textContent.includes('已导入')) {
      el.textContent = `当前字库共 ${st.total} 款：内置 ${st.builtinCount} · 本地导入 ${st.localCount} · GitHub 远程 ${st.githubCount}`;
    }
  }

  _getFilteredScanItems() {
    if (!this._scanFilterText) return this._scannedItems;
    return this._scannedItems.filter(
      (it) =>
        it.name.toLowerCase().includes(this._scanFilterText) ||
        it.path.toLowerCase().includes(this._scanFilterText)
    );
  }

  _updateScanSelectionBar(existingUrls = null) {
    const selAllBtn = this.dialog.querySelector('#fs-scan-select-all-btn');
    const clearBtn = this.dialog.querySelector('#fs-scan-clear-sel-btn');
    const importBtn = this.dialog.querySelector('#fs-scan-import-selected-btn');

    const urlSet = existingUrls || new Set(this.fontLibrary.getCustomFonts().map((f) => f.rawUrl));
    const filteredImportable = this._getFilteredScanItems().filter((it) => !urlSet.has(it.rawUrl));
    const selectedCount = this._scannedItems.filter(
      (it) => this._selectedScanUrls.has(it.rawUrl) && !urlSet.has(it.rawUrl)
    ).length;

    if (selAllBtn) selAllBtn.disabled = filteredImportable.length === 0;
    if (clearBtn) clearBtn.disabled = selectedCount === 0;
    if (importBtn) {
      importBtn.disabled = selectedCount === 0;
      importBtn.textContent = `导入所选 (${selectedCount})`;
    }
  }

  _renderScanResults() {
    const listEl = this.dialog.querySelector('#fs-scan-list');
    const items = this._getFilteredScanItems();
    const existingUrls = new Set(this.fontLibrary.getCustomFonts().map((f) => f.rawUrl));
    this._updateScanSelectionBar(existingUrls);
    listEl.innerHTML = '';

    if (items.length === 0) {
      listEl.innerHTML =
        '<div class="muted-cell">点击上方任意预置 GitHub 手写仓库卡片，或输入公开仓库（如 Chenyu-otf/chenyuluoyan_thin）后扫描</div>';
      return;
    }

    for (const item of items.slice(0, 150)) {
      const already = existingUrls.has(item.rawUrl);
      const checked = !already && this._selectedScanUrls.has(item.rawUrl);

      const row = document.createElement('div');
      row.className = `scan-row${checked ? ' is-selected' : ''}${already ? ' is-imported' : ''}`;

      const checkLabel = document.createElement('label');
      checkLabel.className = 'scan-check-label';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'scan-check';
      cb.disabled = already;
      cb.checked = already || checked;
      cb.addEventListener('change', () => {
        if (cb.checked) this._selectedScanUrls.add(item.rawUrl);
        else this._selectedScanUrls.delete(item.rawUrl);
        row.classList.toggle('is-selected', cb.checked);
        this._updateScanSelectionBar();
      });

      const info = document.createElement('div');
      info.className = 'scan-info';
      const title = document.createElement('div');
      title.className = 'scan-name';
      title.textContent = item.name;
      const meta = document.createElement('div');
      meta.className = 'scan-meta mono';
      meta.textContent = `${item.path}${item.sizeBytes ? ' · ' + formatBytes(item.sizeBytes) : ''}`;
      info.append(title, meta);

      checkLabel.append(cb, info);

      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'btn btn-xs btn-ghost';
      actBtn.textContent = already ? '✓ 已在库中' : '+ 导入';
      actBtn.disabled = already;
      actBtn.addEventListener('click', () => {
        this.fontLibrary.addScannedRemoteFonts([item]);
        this._selectedScanUrls.delete(item.rawUrl);
        this._renderCards();
        this._renderScanResults();
        this.callbacks.onLibraryChanged?.();
        this.callbacks.onToast?.(`已添加「${item.name}」到字库目录`, 'success');
      });

      row.append(checkLabel, actBtn);
      listEl.appendChild(row);
    }
  }

  _renderCards() {
    const grid = this.dialog.querySelector('#fs-card-grid');
    grid.innerHTML = '';

    const defaultFontId = this.callbacks.getDefaultFontId?.() || 'medians:hanzi';
    const selectedBox = this.callbacks.getSelectedBox?.() || null;

    const list = this.fontLibrary.getAllFonts().filter((f) => {
      if (this._activeFilter === 'builtin' && !f.builtin) return false;
      if (this._activeFilter === 'local' && !f.kind.startsWith('local_')) return false;
      if (this._activeFilter === 'github' && f.kind !== 'github_remote') return false;
      if (this._activeFilter === 'cached' && !f.cached && !f.builtin) return false;
      if (this._searchQuery) {
        const hay = `${f.name} ${f.tag || ''} ${f.fileName || ''}`.toLowerCase();
        if (!hay.includes(this._searchQuery)) return false;
      }
      return true;
    });

    if (list.length === 0) {
      grid.innerHTML = '<div class="muted-cell">当前筛选条件下暂无字体</div>';
      return;
    }

    for (const font of list) {
      const card = document.createElement('div');
      const isDefault = font.id === defaultFontId;
      const isLoaded = this.fontLibrary.isLoaded(font.id);
      card.className = `font-card${isDefault ? ' is-default' : ''}`;

      const head = document.createElement('div');
      head.className = 'font-card-head';
      const titleWrap = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'font-card-name';
      nameEl.textContent = font.name;
      const badgeRow = document.createElement('div');
      badgeRow.className = 'font-card-badges';
      const tagPill = document.createElement('span');
      tagPill.className = 'mini-pill';
      tagPill.textContent = font.tag || font.kind;
      badgeRow.appendChild(tagPill);

      const statePill = document.createElement('span');
      statePill.className = `mini-pill ${isLoaded || font.cached ? 'pill-ok' : 'pill-lazy'}`;
      statePill.textContent = isLoaded ? '已就绪' : font.cached ? '本地缓存' : '按需加载';
      badgeRow.appendChild(statePill);

      if (font.vectorType === 'gfont' && font.gfontMeta) {
        if (font.gfontMeta.multiVariantGlyphs > 0) {
          const mv = document.createElement('span');
          mv.className = 'mini-pill';
          mv.textContent = `多变体(${font.gfontMeta.multiVariantGlyphs})`;
          badgeRow.appendChild(mv);
        }
        if (font.gfontMeta.cubicGlyphs > 0) {
          const cb = document.createElement('span');
          cb.className = 'mini-pill';
          cb.textContent = '贝塞尔';
          badgeRow.appendChild(cb);
        }
      }

      if (font.sizeBytes) {
        const sz = document.createElement('span');
        sz.className = 'mini-pill';
        sz.textContent = formatBytes(font.sizeBytes);
        badgeRow.appendChild(sz);
      }
      titleWrap.append(nameEl, badgeRow);
      head.appendChild(titleWrap);

      const sampleEl = document.createElement('div');
      sampleEl.className = 'font-card-sample';
      if (font.kind === 'local_vector' && isLoaded) {
        this._renderVectorSample(font, sampleEl);
      } else {
        sampleEl.style.fontFamily = font.cssFamily;
        sampleEl.textContent = this._sampleText;
      }

      const actions = document.createElement('div');
      actions.className = 'font-card-actions';

      const setDefBtn = document.createElement('button');
      setDefBtn.type = 'button';
      setDefBtn.className = `btn btn-xs ${isDefault ? 'btn-primary is-active' : 'btn-primary'}`;
      setDefBtn.textContent = isDefault ? '✓ 默认' : '设为默认';
      setDefBtn.addEventListener('click', async () => {
        setDefBtn.disabled = true;
        try {
          await this.fontLibrary.ensureFontReady(font.id, this._sampleText);
          this.callbacks.onSetDefaultFont?.(font.id);
          this._renderCards();
        } catch (err) {
          this.callbacks.onToast?.(err.message, 'error');
        } finally {
          setDefBtn.disabled = false;
        }
      });
      actions.appendChild(setDefBtn);

      if (selectedBox) {
        const applyBoxBtn = document.createElement('button');
        applyBoxBtn.type = 'button';
        applyBoxBtn.className = 'btn btn-xs btn-ghost';
        applyBoxBtn.textContent = `用到「${selectedBox.name || '选中框'}」`;
        applyBoxBtn.addEventListener('click', async () => {
          applyBoxBtn.disabled = true;
          try {
            await this.fontLibrary.ensureFontReady(font.id, selectedBox.text || this._sampleText);
            this.callbacks.onApplyToSelectedBox?.(font.id);
            this._renderCards();
          } catch (err) {
            this.callbacks.onToast?.(err.message, 'error');
          } finally {
            applyBoxBtn.disabled = false;
          }
        });
        actions.appendChild(applyBoxBtn);
      }

      if (!isLoaded) {
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'btn btn-xs btn-ghost';
        loadBtn.textContent = '加载预览';
        loadBtn.addEventListener('click', async () => {
          loadBtn.disabled = true;
          loadBtn.textContent = '加载中...';
          try {
            await this.fontLibrary.ensureFontReady(font.id, this._sampleText);
            this._renderCards();
            this.callbacks.onLibraryChanged?.();
          } catch (err) {
            loadBtn.textContent = '重试';
            loadBtn.disabled = false;
            this.callbacks.onToast?.(err.message, 'error');
          }
        });
        actions.appendChild(loadBtn);
      }

      if (!font.builtin && font.vectorType === 'gfont') {
        const svgBtn = document.createElement('button');
        svgBtn.type = 'button';
        svgBtn.className = 'btn btn-xs btn-ghost';
        svgBtn.textContent = '导出 .svg';
        svgBtn.addEventListener('click', async () => {
          svgBtn.disabled = true;
          svgBtn.textContent = '导出中...';
          try {
            const res = await this.fontLibrary.exportGfontAsSvgFont(font.id);
            triggerDownloadText(res.fileName, res.svg);
            this.callbacks.onToast?.(`已导出单线 SVG 字体：${res.fileName} (${res.glyphCount} 字)`, 'success');
          } catch (err) {
            this.callbacks.onToast?.(err.message, 'error');
          } finally {
            svgBtn.disabled = false;
            svgBtn.textContent = '导出 .svg';
          }
        });
        actions.appendChild(svgBtn);
      }

      if (!font.builtin) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-xs btn-danger';
        delBtn.textContent = '移除';
        delBtn.addEventListener('click', async () => {
          await this.fontLibrary.removeCustomFont(font.id);
          this._renderCards();
          this.callbacks.onLibraryChanged?.();
          this.callbacks.onToast?.(`已移除字体「${font.name}」`, 'info');
        });
        actions.appendChild(delBtn);
      }

      card.append(head, sampleEl, actions);
      grid.appendChild(card);
    }
  }

  _renderGfontQuickBar(importedEntries) {
    const bar = this.dialog.querySelector('#fs-gfont-quick-bar');
    if (!bar) return;
    const gfontEntry = [...(importedEntries || [])].reverse().find((e) => e.vectorType === 'gfont');
    if (!gfontEntry) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    bar.classList.remove('hidden');
    bar.innerHTML = '';

    const meta = gfontEntry.gfontMeta || {};
    const parts = [
      `✒️ ${gfontEntry.name}`,
      `v${meta.version ?? 1}`,
      `${gfontEntry.glyphCount || 0} 字形`,
      meta.totalStrokes ? `总 ${Number(meta.totalStrokes).toLocaleString()} 笔` : '',
      meta.multiVariantGlyphs ? `${meta.multiVariantGlyphs} 个多变体` : '',
      meta.cubicGlyphs ? `${meta.cubicGlyphs} 个曲线字` : '',
      meta.parseMs != null ? `解析 ${meta.parseMs}ms` : '',
    ].filter(Boolean);

    const summary = document.createElement('div');
    summary.className = 'gfont-quick-meta';
    summary.textContent = parts.join(' · ');

    const btnRow = document.createElement('div');
    btnRow.className = 'inline-row wrap-row';

    const defBtn = document.createElement('button');
    defBtn.type = 'button';
    defBtn.className = 'btn btn-xs btn-primary';
    defBtn.textContent = '✓ 设为默认字体';
    defBtn.addEventListener('click', async () => {
      defBtn.disabled = true;
      try {
        await this.fontLibrary.ensureFontReady(gfontEntry.id, this._sampleText);
        this.callbacks.onSetDefaultFont?.(gfontEntry.id);
        this._renderCards();
      } finally {
        defBtn.disabled = false;
      }
    });
    btnRow.appendChild(defBtn);

    const selectedBox = this.callbacks.getSelectedBox?.() || null;
    if (selectedBox && selectedBox.kind !== 'svg' && selectedBox.kind !== 'multisign') {
      const boxBtn = document.createElement('button');
      boxBtn.type = 'button';
      boxBtn.className = 'btn btn-xs btn-ghost';
      boxBtn.textContent = `用到「${selectedBox.name || '当前框'}」`;
      boxBtn.addEventListener('click', async () => {
        await this.fontLibrary.ensureFontReady(gfontEntry.id, selectedBox.text || this._sampleText);
        this.callbacks.onApplyToSelectedBox?.(gfontEntry.id);
        this._renderCards();
      });
      btnRow.appendChild(boxBtn);
    }

    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'btn btn-xs btn-ghost';
    expBtn.textContent = '导出 SVG 字体 (.svg)';
    expBtn.addEventListener('click', async () => {
      expBtn.disabled = true;
      try {
        const res = await this.fontLibrary.exportGfontAsSvgFont(gfontEntry.id);
        triggerDownloadText(res.fileName, res.svg);
        this.callbacks.onToast?.(`已导出单线 SVG 字体：${res.fileName} (${res.glyphCount} 字)`, 'success');
      } catch (err) {
        this.callbacks.onToast?.(err.message, 'error');
      } finally {
        expBtn.disabled = false;
      }
    });
    btnRow.appendChild(expBtn);

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn btn-xs btn-ghost';
    viewBtn.textContent = '查看样张卡片';
    viewBtn.addEventListener('click', () => {
      this._activeFilter = 'local';
      this.dialog.querySelectorAll('[data-fs-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.fsFilter === 'local');
      });
      this.switchTab('all');
      this._renderCards();
    });
    btnRow.appendChild(viewBtn);

    bar.append(summary, btnRow);
  }

  _renderVectorSample(font, sampleEl) {
    const vecMap = this.fontLibrary.getVectorGlyphMap(font.id);
    if (!vecMap) {
      sampleEl.style.fontFamily = font.cssFamily;
      sampleEl.textContent = this._sampleText;
      return;
    }

    const svgNs = 'http://www.w3.org/2000/svg';
    sampleEl.classList.add('is-vector-sample');
    sampleEl.innerHTML = '';

    if (vecMap.isGfont && typeof vecMap.renderSampleSvg === 'function') {
      const sampleRes = vecMap.renderSampleSvg(this._sampleText, {
        strokeWidth: 30,
        padding: 120,
        lineHeight: 1150,
      });
      const svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('class', 'font-card-svg-sample');
      svg.setAttribute('viewBox', `0 0 ${sampleRes.width} ${sampleRes.height}`);
      svg.setAttribute('preserveAspectRatio', 'xMinYMid meet');
      svg.setAttribute('aria-label', `${font.name} 单线笔顺样张`);

      const g = document.createElementNS(svgNs, 'g');
      g.setAttribute('fill', 'none');
      g.setAttribute('stroke', 'currentColor');
      g.setAttribute('stroke-width', '30');
      g.setAttribute('stroke-linecap', 'round');
      g.setAttribute('stroke-linejoin', 'round');

      for (let i = 0; i < sampleRes.strokes.length; i++) {
        const p = document.createElementNS(svgNs, 'path');
        p.setAttribute('d', sampleRes.strokes[i].d);
        g.appendChild(p);
      }
      svg.appendChild(g);
      sampleEl.appendChild(svg);
      return;
    }

    // 兼容离线 .svg / .json 单线字库的内联预览
    const chars = Array.from(String(this._sampleText || ''));
    const valid = chars.some((ch) => ch !== ' ' && vecMap.has(ch));
    const displayChars = valid
      ? chars.slice(0, 14)
      : Array.from(vecMap.keys())
          .filter((k) => k && k !== ' ')
          .slice(0, 12);

    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('class', 'font-card-svg-sample');
    svg.setAttribute('preserveAspectRatio', 'xMinYMid meet');

    let cursorX = 0.1;
    const g = document.createElementNS(svgNs, 'g');
    g.setAttribute('fill', 'none');
    g.setAttribute('stroke', 'currentColor');
    g.setAttribute('stroke-width', '0.06');
    g.setAttribute('stroke-linecap', 'round');
    g.setAttribute('stroke-linejoin', 'round');

    for (const ch of displayChars) {
      if (ch === ' ') {
        cursorX += 0.45;
        continue;
      }
      const glyph = vecMap.get(ch);
      if (!glyph) {
        cursorX += 0.45;
        continue;
      }
      for (const stroke of glyph.strokes || []) {
        if (!stroke || stroke.length < 2) continue;
        const d = stroke
          .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${(cursorX + pt.x).toFixed(3)} ${(pt.y + 0.1).toFixed(3)}`)
          .join(' ');
        const p = document.createElementNS(svgNs, 'path');
        p.setAttribute('d', d);
        g.appendChild(p);
      }
      cursorX += Math.max(0.3, Number(glyph.width || 1));
    }

    svg.setAttribute('viewBox', `0 0 ${Math.max(2, cursorX + 0.1).toFixed(2)} 1.25`);
    svg.appendChild(g);
    sampleEl.appendChild(svg);
  }
}
