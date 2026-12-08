/**
 * 汉字单线笔画中线 (Hanzi Medians) 加载与 IndexedDB 本地持久化缓存。
 * 数据来源：hanzi-writer-data (Make Me a Hanzi)
 * 原始坐标系：1024x1024，Y 轴向上递增（顶部约 900，底部约 -124）。
 * 转换为标准向下递增归一化坐标：nx = x / 1024，ny = (900 - y) / 1024。
 */

const DB_NAME = 'GrblWriterFontCache';
const DB_VERSION = 1;
const STORE_NAME = 'hanzi_medians';

const memoryCache = new Map();
const inflightMap = new Map();
let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function readIdb(char) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(char);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdb(char, glyph) {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(glyph, char);
  } catch {
    // ignore storage quota errors
  }
}

export function isCjkChar(char) {
  if (!char) return false;
  const code = char.codePointAt(0);
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

function normalizeMedians(medians) {
  const strokes = [];
  for (const strokePts of medians || []) {
    if (!Array.isArray(strokePts) || strokePts.length < 2) continue;
    const pts = strokePts.map(([x, y]) => ({
      x: Math.max(0, Math.min(1, x / 1024)),
      y: Math.max(-0.05, Math.min(1.05, (900 - y) / 1024)),
    }));
    strokes.push(pts);
  }
  return { width: 1.0, strokes };
}

async function fetchFromCdn(char) {
  const encoded = encodeURIComponent(char);
  const urls = [
    `https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/${encoded}.json`,
    `https://unpkg.com/hanzi-writer-data@2.0.1/${encoded}.json`,
  ];
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json.medians) && json.medians.length > 0) {
        return normalizeMedians(json.medians);
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function getHanziMedianGlyph(char) {
  if (memoryCache.has(char)) {
    return memoryCache.get(char);
  }
  if (inflightMap.has(char)) {
    return inflightMap.get(char);
  }

  const p = (async () => {
    const cached = await readIdb(char);
    if (cached) {
      memoryCache.set(char, cached);
      return cached;
    }
    const fetched = await fetchFromCdn(char);
    if (fetched) {
      memoryCache.set(char, fetched);
      writeIdb(char, fetched);
      return fetched;
    }
    return null;
  })().finally(() => {
    inflightMap.delete(char);
  });

  inflightMap.set(char, p);
  return p;
}

/**
 * 并发预加载文本中所有未缓存的汉字（限并发 8 个）。
 */
export async function prefetchHanziChars(chars, onProgress) {
  const unique = Array.from(new Set(chars)).filter((c) => isCjkChar(c) && !memoryCache.has(c));
  if (unique.length === 0) return { loaded: 0, total: 0 };

  let done = 0;
  let cursor = 0;
  const workerCount = Math.min(8, unique.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < unique.length) {
      const idx = cursor++;
      await getHanziMedianGlyph(unique[idx]);
      done++;
      onProgress?.(done, unique.length);
    }
  });
  await Promise.all(workers);
  return { loaded: done, total: unique.length };
}

export function getCachedHanziGlyphSync(char) {
  return memoryCache.get(char) || null;
}
