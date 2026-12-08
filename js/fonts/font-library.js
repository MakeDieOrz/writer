import { FONT_STORE_NAME, openAssetDb } from '../ui/device-config.js';
import { parseCustomJsonFont, parseSvgFont } from './custom-font.js';
import { createGfontRuntime, generateSvgFont, parseGfont } from './gfont.js';
import { clearSkeletonCache, ensureFontLoaded } from './skeleton.js';

const CATALOG_STORAGE_KEY = 'grbl_writer_font_library_v1';

/**
 * 预置公开 GitHub 中文手写/书法 Raw 字体仓库清单。
 * 体积 <= 50MB 的仓库优先走 jsDelivr 实时文件树扫描；超过 50MB 的大型字体仓库提供已校验 Raw 直链索引并直接从 raw.githubusercontent.com 拉取。
 */
export const PRESET_GITHUB_FONT_REPOS = [
  {
    id: 'wordshub-handwriting',
    label: 'Free-Font 中文手写精选',
    badge: '28款手写',
    repo: 'wordshub/free-font',
    branch: 'master',
    subDir: 'assets/font/中文',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '沐瑶软笔/随心、演示夏行楷/春风楷/秋鸿楷/悠然小楷、清松手写1~3、杨任东竹石体、王汉宗钢笔行楷等',
    fallbackFiles: [
      { path: 'assets/font/中文/沐瑶字体系列/沐瑶软笔手写体.ttf', size: 4673412 },
      { path: 'assets/font/中文/沐瑶字体系列/沐瑶随心手写体.ttf', size: 3505188 },
      { path: 'assets/font/中文/其他字体/手书体.ttf', size: 9022620 },
      { path: 'assets/font/中文/其他字体/江西拙楷.ttf', size: 9917076 },
      { path: 'assets/font/中文/其他字体/清松手寫體/清松手寫體1.ttf', size: 8260608 },
      { path: 'assets/font/中文/其他字体/清松手寫體/清松手寫體2.ttf', size: 5138956 },
      { path: 'assets/font/中文/其他字体/清松手寫體/清松手寫體3.ttf', size: 3514688 },
      { path: 'assets/font/中文/其他字体/演示夏行楷.ttf', size: 10073644 },
      { path: 'assets/font/中文/其他字体/演示春风楷.ttf', size: 9673860 },
      { path: 'assets/font/中文/其他字体/演示悠然小楷.ttf', size: 12639808 },
      { path: 'assets/font/中文/其他字体/演示秋鸿楷.ttf', size: 14923712 },
      { path: 'assets/font/中文/其他字体/演示佛系体.ttf', size: 15172184 },
      { path: 'assets/font/中文/其他字体/钟齐志莽行书.ttf', size: 4063532 },
      { path: 'assets/font/中文/其他字体/杨任东竹石体/杨任东竹石体-Regular.ttf', size: 4301308 },
      { path: 'assets/font/中文/其他字体/杨任东竹石体/杨任东竹石体-Light.ttf', size: 4555344 },
      { path: 'assets/font/中文/其他字体/杨任东竹石体/杨任东竹石体-Medium.ttf', size: 4168588 },
      { path: 'assets/font/中文/其他字体/杨任东竹石体/杨任东竹石体-Bold.ttf', size: 3953912 },
      { path: 'assets/font/中文/其他字体/贤二体.ttf', size: 11033656 },
      { path: 'assets/font/中文/其他字体/问藏书房.ttf', size: 2853872 },
      { path: 'assets/font/中文/刻石录系列/I.鋼筆鶴體.ttf', size: 13085420 },
      { path: 'assets/font/中文/刻石录系列/I.顏體.ttf', size: 8953760 },
      { path: 'assets/font/中文/庞门正道字体系列/庞门正道粗书体.ttf', size: 11094836 },
      { path: 'assets/font/中文/庞门正道字体系列/庞门正道轻松体.otf', size: 3264592 },
      { path: 'assets/font/中文/方正字体系列/方正楷体简体.ttf', size: 3927980 },
      { path: 'assets/font/中文/王汉宗字体系列/王漢宗鋼筆行楷繁.ttf', size: 6278764 },
      { path: 'assets/font/中文/王汉宗字体系列/王漢宗中行書繁.ttf', size: 9618472 },
      { path: 'assets/font/中文/王汉宗字体系列/王漢宗粗楷體簡.ttf', size: 10573088 },
      { path: 'assets/font/中文/王汉宗字体系列/王漢宗顏楷體繁.ttf', size: 8573804 },
    ],
  },
  {
    id: 'jason-handwriting',
    label: '清松手写体 1~8 系列',
    badge: '16款手写',
    repo: 'max32002/jasonhandwritingfonts',
    branch: 'main',
    subDir: 'tw',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '清松日常钢笔/圆珠笔手写体 1~8p，适合多签字人差异化笔迹',
    fallbackFiles: [
      { path: 'tw/JasonHandwriting1-Regular.ttf', size: 19556948, displayName: '清松手写体 1 常规 (JasonHandwriting1-Regular)' },
      { path: 'tw/JasonHandwriting2-Regular.ttf', size: 19785768, displayName: '清松手写体 2 常规 (JasonHandwriting2-Regular)' },
      { path: 'tw/JasonHandwriting3-Regular.ttf', size: 14848228, displayName: '清松手写体 3 常规 (JasonHandwriting3-Regular)' },
      { path: 'tw/JasonHandwriting4-Regular.ttf', size: 19478848, displayName: '清松手写体 4 常规 (JasonHandwriting4-Regular)' },
      { path: 'tw/JasonHandwriting5-Regular.ttf', size: 5880836, displayName: '清松手写体 5 常规 (JasonHandwriting5-Regular)' },
      { path: 'tw/JasonHandwriting5-Light.ttf', size: 7267976, displayName: '清松手写体 5 细体 (JasonHandwriting5-Light)' },
      { path: 'tw/JasonHandwriting5p-Regular.ttf', size: 6991728, displayName: '清松手写体 5p 常规 (JasonHandwriting5p-Regular)' },
      { path: 'tw/JasonHandwriting6-Regular.ttf', size: 7460356, displayName: '清松手写体 6 常规 (JasonHandwriting6-Regular)' },
      { path: 'tw/JasonHandwriting6-Light.ttf', size: 9391928, displayName: '清松手写体 6 细体 (JasonHandwriting6-Light)' },
      { path: 'tw/JasonHandwriting6p-Regular.ttf', size: 8867024, displayName: '清松手写体 6p 常规 (JasonHandwriting6p-Regular)' },
      { path: 'tw/JasonHandwriting7-Regular.ttf', size: 9252788, displayName: '清松手写体 7 常规 (JasonHandwriting7-Regular)' },
      { path: 'tw/JasonHandwriting7p-Regular.ttf', size: 11095476, displayName: '清松手写体 7p 常规 (JasonHandwriting7p-Regular)' },
      { path: 'tw/JasonHandwriting8-Regular.ttf', size: 5778064, displayName: '清松手写体 8 常规 (JasonHandwriting8-Regular)' },
      { path: 'tw/JasonHandwriting8-Light.ttf', size: 8615328, displayName: '清松手写体 8 细体 (JasonHandwriting8-Light)' },
      { path: 'tw/JasonHandwriting8p-Regular.ttf', size: 6331996, displayName: '清松手写体 8p 常规 (JasonHandwriting8p-Regular)' },
      { path: 'tw/JasonHandwriting8p-Light.ttf', size: 8253552, displayName: '清松手写体 8p 细体 (JasonHandwriting8p-Light)' },
    ],
  },
  {
    id: 'chenyuluoyan',
    label: '辰宇落雁体 (钢笔细体)',
    badge: '实时扫描·2款',
    repo: 'Chenyu-otf/chenyuluoyan_thin',
    branch: 'main',
    subDir: '',
    jsdelivrSupported: true,
    preferRaw: false,
    desc: '清秀手写细体，支持 jsDelivr 免限流实时扫描',
    fallbackFiles: [
      { path: 'ChenYuluoyan-2.0-Thin.ttf', size: 9522140, displayName: '辰宇落雁体 Thin 2.0' },
      { path: 'ChenYuluoyan-Thin-Monospaced.ttf', size: 4515324, displayName: '辰宇落雁体等宽 Thin' },
    ],
  },
  {
    id: 'lxgw-marker',
    label: '霞鹜漫黑 (马克笔手写)',
    badge: '实时扫描·1款',
    repo: 'lxgw/LxgwMarkerGothic',
    branch: 'main',
    subDir: 'fonts/ttf',
    jsdelivrSupported: true,
    preferRaw: false,
    desc: '轻快马克笔手写体，体积仅 3.6MB 下载极速',
    fallbackFiles: [
      { path: 'fonts/ttf/LXGWMarkerGothic-Regular.ttf', size: 3621880, displayName: '霞鹜漫黑 Regular' },
    ],
  },
  {
    id: 'lxgw-wenkai',
    label: '霞鹜文楷全系',
    badge: '6款楷书',
    repo: 'lxgw/LxgwWenKai',
    branch: 'main',
    subDir: 'fonts/TTF',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '温润硬笔楷书（Light / Regular / Medium 及 Mono 等宽版）',
    fallbackFiles: [
      { path: 'fonts/TTF/LXGWWenKai-Light.ttf', size: 28625516, displayName: '霞鹜文楷 Light' },
      { path: 'fonts/TTF/LXGWWenKai-Regular.ttf', size: 25928940, displayName: '霞鹜文楷 Regular' },
      { path: 'fonts/TTF/LXGWWenKai-Medium.ttf', size: 25800076, displayName: '霞鹜文楷 Medium' },
      { path: 'fonts/TTF/LXGWWenKaiMono-Light.ttf', size: 28645564, displayName: '霞鹜文楷 Mono Light' },
      { path: 'fonts/TTF/LXGWWenKaiMono-Regular.ttf', size: 25957300, displayName: '霞鹜文楷 Mono Regular' },
      { path: 'fonts/TTF/LXGWWenKaiMono-Medium.ttf', size: 25864536, displayName: '霞鹜文楷 Mono Medium' },
    ],
  },
  {
    id: 'max-naikai',
    label: '内海手写体 (Naikai)',
    badge: '6款手写',
    repo: 'max32002/naikaifont',
    branch: 'master',
    subDir: 'tw',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '圆润手写体（含 4.6MB 精简 Lite 版）',
    fallbackFiles: [
      { path: 'tw/NaikaiFont-Regular-Lite.ttf', size: 4664452, displayName: '内海手写体 Lite 精简版 (4.6MB)' },
      { path: 'tw/NaikaiFont-ExtraLight.ttf', size: 34594764, displayName: '内海手写体 ExtraLight' },
      { path: 'tw/NaikaiFont-Light.ttf', size: 34143132, displayName: '内海手写体 Light' },
      { path: 'tw/NaikaiFont-Regular.ttf', size: 26254192, displayName: '内海手写体 Regular' },
      { path: 'tw/NaikaiFont-Medium.ttf', size: 36223968, displayName: '内海手写体 Medium' },
      { path: 'tw/NaikaiFont-SemiBold.ttf', size: 37776240, displayName: '内海手写体 SemiBold' },
    ],
  },
  {
    id: 'max-bakudai',
    label: '莫大毛笔手写体',
    badge: '5款毛笔',
    repo: 'max32002/bakudaifont',
    branch: 'master',
    subDir: 'tw',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '毛笔书法手写体，适合签字放大',
    fallbackFiles: [
      { path: 'tw/Bakudai-ExtraLight.ttf', size: 15724032, displayName: '莫大毛笔手写体 ExtraLight' },
      { path: 'tw/Bakudai-Light.ttf', size: 15832792, displayName: '莫大毛笔手写体 Light' },
      { path: 'tw/Bakudai-Regular.ttf', size: 14232448, displayName: '莫大毛笔手写体 Regular' },
      { path: 'tw/Bakudai-Medium.ttf', size: 16648360, displayName: '莫大毛笔手写体 Medium' },
      { path: 'tw/Bakudai-Bold.ttf', size: 16711616, displayName: '莫大毛笔手写体 Bold' },
    ],
  },
  {
    id: 'google-fonts-zh',
    label: 'Google Fonts 中文书法',
    badge: '10款精选',
    repo: 'google/fonts',
    branch: 'main',
    subDir: 'ofl',
    jsdelivrSupported: false,
    preferRaw: true,
    desc: '马善政、志莽行书、龙藏、刘建毛草、站酷系列、霞鹜文楷 TC 原始 TTF',
    fallbackFiles: [
      { path: 'ofl/mashanzheng/MaShanZheng-Regular.ttf', size: 5857936, displayName: '马善政毛笔楷书 (MaShanZheng)' },
      { path: 'ofl/zhimangxing/ZhiMangXing-Regular.ttf', size: 4063532, displayName: '钟齐志莽行书 (ZhiMangXing)' },
      { path: 'ofl/longcang/LongCang-Regular.ttf', size: 5162508, displayName: '龙藏体行书 (LongCang)' },
      { path: 'ofl/liujianmaocao/LiuJianMaoCao-Regular.ttf', size: 4951804, displayName: '刘建毛草 (LiuJianMaoCao)' },
      { path: 'ofl/zcoolxiaowei/ZCOOLXiaoWei-Regular.ttf', size: 6313808, displayName: '站酷小薇体 (ZCOOLXiaoWei)' },
      { path: 'ofl/zcoolkuaile/ZCOOLKuaiLe-Regular.ttf', size: 1514968, displayName: '站酷快乐体 (ZCOOLKuaiLe)' },
      { path: 'ofl/zcoolqingkehuangyou/ZCOOLQingKeHuangYou-Regular.ttf', size: 8328684, displayName: '站酷庆科黄油体 (HuangYou)' },
      { path: 'ofl/lxgwwenkaitc/LXGWWenKaiTC-Regular.ttf', size: 13110528, displayName: '霞鹜文楷 TC Regular' },
      { path: 'ofl/lxgwwenkaitc/LXGWWenKaiTC-Light.ttf', size: 13771744, displayName: '霞鹜文楷 TC Light' },
      { path: 'ofl/lxgwwenkaimonotc/LXGWWenKaiMonoTC-Regular.ttf', size: 13122932, displayName: '霞鹜文楷 Mono TC Regular' },
    ],
  },
];

function findPresetRepo(owner, repo, presetId = '') {
  if (presetId) {
    const byId = PRESET_GITHUB_FONT_REPOS.find((p) => p.id === presetId);
    if (byId) return byId;
  }
  const slug = `${owner}/${repo}`.toLowerCase();
  return PRESET_GITHUB_FONT_REPOS.find((p) => p.repo.toLowerCase() === slug) || null;
}

/**
 * 内置精品字体库（17 款：规范笔顺 + 14 款实测可用的分包开源中文手写体 + 2 款离线系统字体）。
 * 所有 web_css 字体按需注入 CSS 与 Unicode-range 分包加载，不阻塞首屏。
 */
export const BUILTIN_FONTS = [
  {
    id: 'medians:hanzi',
    name: '规范汉字中线 + Hershey',
    tag: '单线笔顺',
    kind: 'medians',
    cssFamily: '"KaiTi", "STKaiti", serif',
    builtin: true,
    cached: true,
  },
  {
    id: 'web:hongleixingshu',
    name: '鸿雷行书',
    tag: '硬笔行书',
    kind: 'web_css',
    cssFamily: '"hongleixingshu", "STXingkai", cursive',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-hongleixingshu-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:zhimangxing',
    name: '钟齐志莽行书',
    tag: '洒脱行书',
    kind: 'web_css',
    cssFamily: '"Zhi Mang Xing", "STXingkai", cursive',
    cssUrl: 'https://fonts.googleapis.com/css2?family=Zhi+Mang+Xing&display=swap',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:slideyouran',
    name: '演示悠然小楷',
    tag: '钢笔小楷',
    kind: 'web_css',
    cssFamily: '"slideyouran", "KaiTi", serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-slideyouran-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:slideqiuhong',
    name: '演示秋鸿楷',
    tag: '流畅行楷',
    kind: 'web_css',
    cssFamily: '"Slideqiuhong", "KaiTi", serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-slideqiuhong-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:yozai',
    name: '悠哉手写体',
    tag: '日常硬笔',
    kind: 'web_css',
    cssFamily: '"Yozai", "KaiTi", sans-serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-yozai-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:lxgwwenkai',
    name: '霞鹜文楷',
    tag: '温润楷书',
    kind: 'web_css',
    cssFamily: '"LXGW WenKai", "KaiTi", serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:hongleisim',
    name: '鸿雷板书简体',
    tag: '硬笔板书',
    kind: 'web_css',
    cssFamily: '"honglei sim", "KaiTi", cursive',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-honglei-sim-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:hongleizhuoshu',
    name: '鸿雷拙书',
    tag: '拙朴手写',
    kind: 'web_css',
    cssFamily: '"HongLeiZhuoShu", "KaiTi", cursive',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-hong-lei-zhuo-shu-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:slidefu',
    name: '演示佛系体',
    tag: '随性手写',
    kind: 'web_css',
    cssFamily: '"Slidefu", "KaiTi", cursive',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-slidefu-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:longcang',
    name: '龙藏行书',
    tag: '行草手写',
    kind: 'web_css',
    cssFamily: '"Long Cang", "STKaiti", cursive',
    cssUrl: 'https://fonts.googleapis.com/css2?family=Long+Cang&display=swap',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:mashanzheng',
    name: '马善政毛笔楷书',
    tag: '毛笔楷书',
    kind: 'web_css',
    cssFamily: '"Ma Shan Zheng", "KaiTi", serif',
    cssUrl: 'https://fonts.googleapis.com/css2?family=Ma+Shan+Zheng&display=swap',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:liujianmaocao',
    name: '刘建毛草',
    tag: '奔放草书',
    kind: 'web_css',
    cssFamily: '"Liu Jian Mao Cao", "STXingkai", cursive',
    cssUrl: 'https://fonts.googleapis.com/css2?family=Liu+Jian+Mao+Cao&display=swap',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:fzkai',
    name: '方正楷体',
    tag: '端正楷书',
    kind: 'web_css',
    cssFamily: '"FZKai-Z03", "KaiTi", serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-fz-kai-z-03-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'web:alimamadakai',
    name: '阿里妈妈东方大楷',
    tag: '浑厚大楷',
    kind: 'web_css',
    cssFamily: '"Alimama DongFangDaKai", "KaiTi", serif',
    cssUrl: 'https://cdn.jsdelivr.net/npm/cn-fontsource-alimama-dong-fang-da-kai-regular/font.css',
    builtin: true,
    cached: false,
  },
  {
    id: 'sys:kaiti',
    name: '系统楷体（离线）',
    tag: '本机离线',
    kind: 'sys',
    cssFamily: '"KaiTi", "STKaiti", "Kaiti SC", serif',
    builtin: true,
    cached: true,
  },
  {
    id: 'sys:xingkai',
    name: '系统行楷（离线）',
    tag: '本机离线',
    kind: 'sys',
    cssFamily: '"STXingkai", "Xingkai SC", "KaiTi", cursive',
    builtin: true,
    cached: true,
  },
];

async function idbGetFont(key) {
  const db = await openAssetDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readonly');
      const req = tx.objectStore(FONT_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutFont(key, value) {
  const db = await openAssetDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
      tx.objectStore(FONT_STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeleteFont(key) {
  const db = await openAssetDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
      tx.objectStore(FONT_STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function cleanDisplayName(filename) {
  return String(filename || '未命名字体')
    .replace(/\.(ttf|otf|woff2?|gfont|svg|json)$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();
}

function validateBinaryFontBuffer(buf) {
  if (!buf || buf.byteLength < 64) {
    throw new Error('字体文件为空或过小');
  }
  const bytes = new Uint8Array(buf, 0, Math.min(64, buf.byteLength));
  const asciiHead = String.fromCharCode(...bytes.slice(0, Math.min(40, bytes.length)));
  if (asciiHead.startsWith('version https://git-lfs')) {
    throw new Error('该链接为 Git LFS 指针而非真实字体文件，请改用本地导入或非 LFS 仓库');
  }
  if (/^\s*<(?:!doctype|html|xml)/i.test(asciiHead)) {
    throw new Error('下载内容为网页 HTML 而非字体文件，请确认使用的是 raw 直链');
  }
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const isTrueType = bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0;
  const isValid =
    isTrueType || tag === 'OTTO' || tag === 'true' || tag === 'ttcf' || tag === 'wOFF' || tag === 'wOF2';
  if (!isValid) {
    throw new Error(`无效的字体二进制头 (${tag})，仅支持 TTF/OTF/WOFF/WOFF2`);
  }
}

function sanitizeFamilyToken(id) {
  return `GrblUserFont_${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export class FontLibrary {
  constructor() {
    this.customFonts = [];
    this._loadedIds = new Set(['medians:hanzi', 'sys:kaiti', 'sys:xingkai']);
    this._inflight = new Map();
    this._injectedCssUrls = new Set();
    this._vectorMaps = new Map();
    this._loadCustomCatalog();
  }

  _loadCustomCatalog() {
    try {
      const raw = localStorage.getItem(CATALOG_STORAGE_KEY);
      if (!raw) return;
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        this.customFonts = list.filter((item) => item && item.id && item.name);
      }
    } catch {
      this.customFonts = [];
    }
  }

  _saveCustomCatalog() {
    try {
      localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(this.customFonts));
    } catch {
      // ignore quota error
    }
  }

  getAllFonts() {
    return [...BUILTIN_FONTS, ...this.customFonts];
  }

  getCustomFonts() {
    return [...this.customFonts];
  }

  getFontById(id) {
    return this.getAllFonts().find((f) => f.id === id) || BUILTIN_FONTS[0];
  }

  isLoaded(id) {
    return this._loadedIds.has(id);
  }

  getVectorGlyphMap(id) {
    return this._vectorMaps.get(id) || null;
  }

  getStats() {
    const localCount = this.customFonts.filter(
      (f) => f.kind === 'local_binary' || f.kind === 'local_vector'
    ).length;
    const githubCount = this.customFonts.filter((f) => f.kind === 'github_remote').length;
    const cachedCount = this.customFonts.filter((f) => f.cached).length;
    return {
      total: BUILTIN_FONTS.length + this.customFonts.length,
      builtinCount: BUILTIN_FONTS.length,
      localCount,
      githubCount,
      cachedCount,
    };
  }

  async ensureFontReady(fontId, sampleText = '永', onStatus) {
    const font = this.getFontById(fontId);
    if (!font) return null;

    if (this._loadedIds.has(font.id)) {
      if (font.kind === 'web_css') {
        await ensureFontLoaded(font.cssFamily, sampleText);
      }
      return font;
    }

    if (this._inflight.has(font.id)) {
      await this._inflight.get(font.id);
      return font;
    }

    const promise = this._doLoadFont(font, sampleText, onStatus).finally(() => {
      this._inflight.delete(font.id);
    });
    this._inflight.set(font.id, promise);
    await promise;
    return font;
  }

  async _doLoadFont(font, sampleText, onStatus) {
    if (font.kind === 'medians' || font.kind === 'sys') {
      if (font.kind === 'sys') {
        await ensureFontLoaded(font.cssFamily, sampleText);
      }
      this._loadedIds.add(font.id);
      return;
    }

    if (font.kind === 'web_css') {
      onStatus?.(`正在按需加载开源字体「${font.name}」...`);
      await this._ensureCssInjected(font.cssUrl);
      await ensureFontLoaded(font.cssFamily, sampleText);
      clearSkeletonCache(font.cssFamily);
      this._loadedIds.add(font.id);
      return;
    }

    if (font.kind === 'local_binary') {
      const buf = await idbGetFont(font.id);
      if (!buf) {
        throw new Error(`本地缓存中缺少「${font.name}」字体数据，请重新导入`);
      }
      await this._registerFontFace(font, buf);
      this._loadedIds.add(font.id);
      return;
    }

    if (font.kind === 'local_vector') {
      if (font.vectorType === 'gfont') {
        const buf = await idbGetFont(font.id);
        if (!buf) {
          throw new Error(`本地缓存中缺少「${font.name}」.gfont 数据，请重新导入`);
        }
        onStatus?.(`正在离线解析单线字库「${font.name}」...`);
        const parsed = await parseGfont(buf);
        const runtime = createGfontRuntime(parsed);
        this._vectorMaps.set(font.id, runtime);
        this._loadedIds.add(font.id);
        return;
      }
      const text = await idbGetFont(font.id);
      if (!text) {
        throw new Error(`本地缓存中缺少「${font.name}」矢量数据`);
      }
      const map = font.vectorType === 'svg' ? parseSvgFont(text) : parseCustomJsonFont(text);
      this._vectorMaps.set(font.id, map);
      this._loadedIds.add(font.id);
      return;
    }

    if (font.kind === 'github_remote') {
      let buf = await idbGetFont(font.id);
      if (!buf) {
        onStatus?.(`正在从 GitHub/CDN 下载「${font.name}」...`);
        buf = await this._fetchRemoteFontWithFallback(font);
        await idbPutFont(font.id, buf);
        font.cached = true;
        font.sizeBytes = buf.byteLength;
        this._saveCustomCatalog();
      }
      await this._registerFontFace(font, buf);
      this._loadedIds.add(font.id);
    }
  }

  async _registerFontFace(font, buf) {
    const token = font.faceName || sanitizeFamilyToken(font.id);
    const face = new FontFace(token, buf);
    const loadedFace = await face.load();
    document.fonts.add(loadedFace);
    clearSkeletonCache(font.cssFamily);
  }

  _ensureCssInjected(url) {
    if (!url || typeof document === 'undefined') return Promise.resolve();
    if (this._injectedCssUrls.has(url)) return Promise.resolve();

    return new Promise((resolve) => {
      const existing = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).find(
        (el) => el.href === url
      );
      if (existing) {
        this._injectedCssUrls.add(url);
        resolve();
        return;
      }
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      const done = () => {
        this._injectedCssUrls.add(url);
        resolve();
      };
      const timer = setTimeout(done, 4500);
      link.onload = () => {
        clearTimeout(timer);
        done();
      };
      link.onerror = () => {
        clearTimeout(timer);
        resolve();
      };
      document.head.appendChild(link);
    });
  }

  async _fetchRemoteFontWithFallback(font) {
    const candidates = [];
    const preferRawFirst =
      Boolean(font.preferRaw) || (font.sizeBytes && font.sizeBytes >= 48 * 1024 * 1024);
    if (preferRawFirst) {
      if (font.rawUrl) candidates.push(font.rawUrl);
      if (font.jsdelivrUrl && !candidates.includes(font.jsdelivrUrl)) candidates.push(font.jsdelivrUrl);
    } else {
      if (font.jsdelivrUrl) candidates.push(font.jsdelivrUrl);
      if (font.rawUrl && !candidates.includes(font.rawUrl)) candidates.push(font.rawUrl);
    }

    let lastErr = null;
    for (const url of candidates) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 28000);
      try {
        const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
        clearTimeout(timer);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        validateBinaryFontBuffer(buf);
        return buf;
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
      }
    }
    throw new Error(`下载「${font.name}」失败：${lastErr?.message || '网络异常'}`);
  }

  /**
   * 导入本地单个/多个字体文件或整个文件夹（支持 .gfont / TTF / OTF / WOFF / WOFF2 / SVG Font / JSON）。
   */
  async importLocalFiles(fileList, onProgress) {
    const files = Array.from(fileList || []).filter((f) => {
      if (!f || !f.name) return false;
      const rel = f.webkitRelativePath || f.name;
      if (rel.includes('__MACOSX') || f.name.startsWith('.')) return false;
      return /\.(ttf|otf|woff2?|gfont|svg|json)$/i.test(f.name);
    });

    const imported = [];
    const failed = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      onProgress?.(i + 1, files.length, file.name);
      try {
        const ext = file.name.split('.').pop().toLowerCase();
        const baseName = cleanDisplayName(file.name);
        const dupId = this.customFonts.find(
          (f) => f.kind.startsWith('local_') && f.fileName === file.name && f.sizeBytes === file.size
        )?.id;

        if (ext === 'svg' || ext === 'json') {
          const text = await file.text();
          const map = ext === 'svg' ? parseSvgFont(text) : parseCustomJsonFont(text);
          const id = dupId || `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          await idbPutFont(id, text);
          const entry = {
            id,
            name: baseName,
            tag: ext === 'svg' ? `单线SVG(${map.size}字)` : `单线JSON(${map.size}字)`,
            kind: 'local_vector',
            vectorType: ext,
            cssFamily: '"KaiTi", serif',
            fileName: file.name,
            sizeBytes: file.size,
            glyphCount: map.size,
            cached: true,
          };
          this._vectorMaps.set(id, map);
          this._loadedIds.add(id);
          this._upsertCustomEntry(entry);
          imported.push(entry);
        } else if (ext === 'gfont') {
          const t0 = performance.now();
          const buf = await file.arrayBuffer();
          const parsed = await parseGfont(buf, {
            onProgress: (done, total) => onProgress?.(i + 1, files.length, `${file.name} (${done}/${total} 字形)`),
          });
          const runtime = createGfontRuntime(parsed);
          const id = dupId || `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          await idbPutFont(id, buf);
          const entry = {
            id,
            name: baseName,
            tag: `单线GFONT(${parsed.stats.totalGlyphs}字)`,
            kind: 'local_vector',
            vectorType: 'gfont',
            cssFamily: '"KaiTi", serif',
            fileName: file.name,
            sizeBytes: buf.byteLength,
            glyphCount: parsed.stats.totalGlyphs,
            gfontMeta: {
              version: parsed.version,
              cjkCount: parsed.stats.cjkCount,
              asciiCount: parsed.stats.asciiCount,
              multiVariantGlyphs: parsed.stats.multiVariantGlyphs,
              cubicGlyphs: parsed.stats.cubicGlyphs,
              totalStrokes: parsed.stats.totalStrokes,
              parseMs: Math.round(performance.now() - t0),
            },
            cached: true,
          };
          this._vectorMaps.set(id, runtime);
          this._loadedIds.add(id);
          this._upsertCustomEntry(entry);
          imported.push(entry);
        } else {
          const buf = await file.arrayBuffer();
          validateBinaryFontBuffer(buf);
          const id = dupId || `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const faceName = sanitizeFamilyToken(id);
          await idbPutFont(id, buf);
          const entry = {
            id,
            name: baseName,
            tag: `本地 ${ext.toUpperCase()}`,
            kind: 'local_binary',
            faceName,
            cssFamily: `"${faceName}", "KaiTi", serif`,
            fileName: file.name,
            sizeBytes: buf.byteLength,
            cached: true,
          };
          await this._registerFontFace(entry, buf);
          this._loadedIds.add(id);
          this._upsertCustomEntry(entry);
          imported.push(entry);
        }
      } catch (err) {
        failed.push({ file: file.name, error: err.message });
      }
    }

    this._saveCustomCatalog();
    return { imported, failed, totalMatched: files.length };
  }

  _upsertCustomEntry(entry) {
    const idx = this.customFonts.findIndex((f) => f.id === entry.id);
    if (idx >= 0) {
      this.customFonts[idx] = entry;
    } else {
      this.customFonts.push(entry);
    }
  }

  /**
   * 规范化单个远程字体 URL（兼容 github.com/blob、raw.githubusercontent.com、cdn.jsdelivr.net/gh 等）。
   */
  parseRemoteFontUrl(rawInput) {
    const clean = String(rawInput || '').trim();
    if (!clean) throw new Error('请输入字体文件链接');
    let u;
    try {
      u = new URL(clean);
    } catch {
      throw new Error('链接格式无效，请以 https:// 开头');
    }

    let rawUrl = u.href;
    let jsdelivrUrl = '';
    let preferRaw = false;
    const fileName = decodeURIComponent(u.pathname.split('/').pop() || 'remote_font.ttf');

    // github.com/owner/repo/blob/branch/path/font.ttf
    const blobMatch = u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
    if (u.hostname === 'github.com' && blobMatch) {
      const [, owner, repo, branch, filePath] = blobMatch;
      rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
      jsdelivrUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${filePath}`;
      preferRaw = Boolean(findPresetRepo(owner, repo)?.preferRaw);
    } else if (u.hostname === 'raw.githubusercontent.com') {
      const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/);
      if (m) {
        const [, owner, repo, branch, filePath] = m;
        jsdelivrUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${filePath}`;
        preferRaw = Boolean(findPresetRepo(owner, repo)?.preferRaw);
      }
    } else if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/gh/')) {
      const m = u.pathname.match(/^\/gh\/([^/@]+)\/([^/@]+)@([^/]+)\/(.+)$/);
      if (m) {
        const [, owner, repo, branch, filePath] = m;
        jsdelivrUrl = u.href;
        rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
        preferRaw = Boolean(findPresetRepo(owner, repo)?.preferRaw);
      }
    }

    return {
      name: cleanDisplayName(fileName),
      rawUrl,
      jsdelivrUrl,
      preferRaw,
    };
  }

  async addRemoteFontUrl(url, customName = '', { preload = false } = {}) {
    const parsed = this.parseRemoteFontUrl(url);
    const existing = this.customFonts.find((f) => f.rawUrl === parsed.rawUrl);
    const id = existing?.id || `gh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
      id,
      name: (customName || '').trim() || parsed.name,
      tag: 'GitHub 远程',
      kind: 'github_remote',
      faceName: existing?.faceName || sanitizeFamilyToken(id),
      cssFamily: `"${existing?.faceName || sanitizeFamilyToken(id)}", "KaiTi", serif`,
      rawUrl: parsed.rawUrl,
      jsdelivrUrl: parsed.jsdelivrUrl,
      preferRaw: Boolean(parsed.preferRaw),
      sizeBytes: existing?.sizeBytes || 0,
      cached: Boolean(existing?.cached),
    };
    this._upsertCustomEntry(entry);
    this._saveCustomCatalog();

    if (preload) {
      await this.ensureFontReady(entry.id, '永');
    }
    return entry;
  }

  /**
   * 扫描公开 GitHub 仓库或子目录下的所有 .ttf/.otf/.woff/.woff2 文件列表（不预先下载二进制）。
   * 自动支持预置仓库直出清单、jsDelivr 无 Token 文件树索引、以及 GitHub Git Trees API（填 Token 可拉全量最新提交）。
   */
  async scanGitHubRepo(input, { branch = '', token = '', presetId = '', forceLiveApi = false } = {}) {
    const clean = String(input || '').trim().replace(/\/+$/, '');
    if (!clean) throw new Error('请输入 GitHub 仓库或文件夹地址');

    let owner = '';
    let repo = '';
    let detectedBranch = branch.trim();
    let subDir = '';

    const shortMatch = clean.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/(.+))?$/);
    if (shortMatch && !clean.includes('://')) {
      owner = shortMatch[1];
      repo = shortMatch[2];
      subDir = shortMatch[3] || '';
    } else {
      const u = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
      if (u.hostname !== 'github.com') {
        throw new Error('仓库扫描仅支持 github.com 仓库地址或 owner/repo 短名');
      }
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length < 2) throw new Error('无效的 GitHub 仓库地址');
      owner = parts[0];
      repo = parts[1].replace(/\.git$/, '');
      if (parts[2] === 'tree' && parts[3]) {
        if (!detectedBranch) detectedBranch = parts[3];
        subDir = parts.slice(4).join('/');
      }
    }

    const preset = findPresetRepo(owner, repo, presetId);
    if (preset) {
      const [pOwner, pRepo] = preset.repo.split('/');
      owner = pOwner;
      repo = pRepo;
    }

    const filterAndBuild = (entries, usedBranch) => {
      const normalizedSub = subDir ? decodeURIComponent(subDir).replace(/^\/+|\/+$/g, '') : '';
      return entries
        .filter((item) => {
          const p = item.path || '';
          if (!/\.(ttf|otf|woff2?)$/i.test(p)) return false;
          if (normalizedSub && !p.startsWith(normalizedSub + '/') && p !== normalizedSub) {
            return false;
          }
          return true;
        })
        .map((item) => {
          const p = item.path.replace(/^\/+/, '');
          const encPath = p.split('/').map(encodeURIComponent).join('/');
          return {
            name: item.displayName || cleanDisplayName(p.split('/').pop()),
            path: p,
            sizeBytes: Number(item.size || 0),
            owner,
            repo,
            branch: usedBranch,
            preferRaw: Boolean(preset?.preferRaw),
            rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${usedBranch}/${encPath}`,
            jsdelivrUrl: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${usedBranch}/${encPath}`,
          };
        })
        .sort((a, b) => a.path.localeCompare(b.path));
    };

    const hasToken = Boolean(token && token.trim());
    const presetBranch = detectedBranch || preset?.branch || '';

    // 路径 A：已校验过且不超 50MB 的预置仓库，直接走 jsDelivr 零限流实时扫描
    if (preset && preset.jsdelivrSupported && !hasToken && !forceLiveApi) {
      const b = presetBranch || 'main';
      try {
        const jsdRes = await fetch(
          `https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}@${encodeURIComponent(b)}?structure=flat`
        );
        if (jsdRes.ok) {
          const jsdJson = await jsdRes.json();
          const files = (jsdJson.files || []).map((f) => ({
            path: String(f.name || '').replace(/^\/+/, ''),
            size: Number(f.size || 0),
          }));
          return { items: filterAndBuild(files, b), source: 'jsdelivr', repo: `${owner}/${repo}`, branch: b };
        }
      } catch {
        // fallback to preset manifest below
      }
      if (Array.isArray(preset.fallbackFiles) && preset.fallbackFiles.length > 0) {
        return {
          items: filterAndBuild(preset.fallbackFiles, b),
          source: 'preset_manifest',
          repo: `${owner}/${repo}`,
          branch: b,
        };
      }
    }

    // 路径 B：预置大型字体仓库 (>50MB) 无 Token 时直接返回已校验的 Raw 清单，避免浏览器触发 403 限流报错
    if (preset && !preset.jsdelivrSupported && !hasToken && !forceLiveApi && Array.isArray(preset.fallbackFiles)) {
      const b = presetBranch || 'main';
      return {
        items: filterAndBuild(preset.fallbackFiles, b),
        source: 'preset_manifest',
        repo: `${owner}/${repo}`,
        branch: b,
      };
    }

    // 路径 C：用户填了 Token、开启强制实时扫描或自定义外部仓库 -> GitHub API -> jsDelivr -> 预置清单兜底
    const headers = { Accept: 'application/vnd.github+json' };
    if (hasToken) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const branchesToTry = detectedBranch ? [detectedBranch] : [];
    if (preset?.branch && !branchesToTry.includes(preset.branch)) {
      branchesToTry.push(preset.branch);
    }
    if (branchesToTry.length === 0) {
      try {
        const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
        if (repoRes.ok) {
          const meta = await repoRes.json();
          if (meta?.default_branch && !branchesToTry.includes(meta.default_branch)) {
            branchesToTry.unshift(meta.default_branch);
          }
        }
      } catch {
        // fallback below
      }
    }
    for (const b of ['main', 'master']) {
      if (!branchesToTry.includes(b)) branchesToTry.push(b);
    }

    let lastStatus = 0;
    for (const b of branchesToTry) {
      try {
        const treeRes = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(b)}?recursive=1`,
          { headers }
        );
        lastStatus = treeRes.status;
        if (treeRes.ok) {
          const treeJson = await treeRes.json();
          const blobs = (treeJson.tree || []).filter((t) => t.type === 'blob');
          return { items: filterAndBuild(blobs, b), source: 'github_api', repo: `${owner}/${repo}`, branch: b };
        }
      } catch {
        // try next or jsDelivr fallback
      }
    }

    for (const b of branchesToTry) {
      try {
        const jsdRes = await fetch(
          `https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}@${encodeURIComponent(b)}?structure=flat`
        );
        if (jsdRes.ok) {
          const jsdJson = await jsdRes.json();
          const files = (jsdJson.files || []).map((f) => ({
            path: String(f.name || '').replace(/^\/+/, ''),
            size: Number(f.size || 0),
          }));
          return { items: filterAndBuild(files, b), source: 'jsdelivr', repo: `${owner}/${repo}`, branch: b };
        }
      } catch {
        // ignore
      }
    }

    if (preset && Array.isArray(preset.fallbackFiles) && preset.fallbackFiles.length > 0) {
      const b = presetBranch || preset.branch || 'main';
      return {
        items: filterAndBuild(preset.fallbackFiles, b),
        source: 'preset_manifest',
        repo: `${owner}/${repo}`,
        branch: b,
      };
    }

    if (lastStatus === 403) {
      throw new Error('GitHub API 匿名速率限制已达上限（403），可选择上方预置仓库、填入只读 Token 或直接粘贴 Raw 字体链接');
    }
    throw new Error(`无法读取仓库 ${owner}/${repo} 文件列表（请确认仓库为 Public 且分支名正确）`);
  }

  addScannedRemoteFonts(items) {
    const added = [];
    for (const item of items || []) {
      const existing = this.customFonts.find((f) => f.rawUrl === item.rawUrl);
      if (existing) {
        if (item.preferRaw && !existing.preferRaw) {
          existing.preferRaw = true;
        }
        added.push(existing);
        continue;
      }
      const id = `gh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const faceName = sanitizeFamilyToken(id);
      const entry = {
        id,
        name: item.name,
        tag: `GitHub·${item.repo}`,
        kind: 'github_remote',
        faceName,
        cssFamily: `"${faceName}", "KaiTi", serif`,
        rawUrl: item.rawUrl,
        jsdelivrUrl: item.jsdelivrUrl || '',
        preferRaw: Boolean(item.preferRaw),
        sizeBytes: Number(item.sizeBytes || 0),
        cached: false,
      };
      this.customFonts.push(entry);
      added.push(entry);
    }
    this._saveCustomCatalog();
    return added;
  }

  async removeCustomFont(id) {
    this.customFonts = this.customFonts.filter((f) => f.id !== id);
    this._loadedIds.delete(id);
    this._vectorMaps.delete(id);
    this._saveCustomCatalog();
    await idbDeleteFont(id);
  }

  async exportGfontAsSvgFont(fontId, options = {}) {
    await this.ensureFontReady(fontId);
    const font = this.getFontById(fontId);
    const runtime = this._vectorMaps.get(fontId);
    if (!runtime || typeof runtime.getParsed !== 'function') {
      throw new Error('该字体不是 .gfont 单线字库，无法导出 SVG Font');
    }
    const res = generateSvgFont(runtime.getParsed(), {
      fontFamily: font.name,
      ...options,
    });
    return {
      ...res,
      fileName: `${font.name}.svg`,
    };
  }

  async clearAllCustomBinaryCaches() {
    for (const f of this.customFonts) {
      if (f.kind === 'github_remote') {
        f.cached = false;
        this._loadedIds.delete(f.id);
        await idbDeleteFont(f.id);
      }
    }
    this._saveCustomCatalog();
  }
}
