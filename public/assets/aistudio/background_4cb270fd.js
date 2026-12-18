// background.js — service worker (Chrome MV3). داده‌های پایدار در IndexedDB (idb.js) ذخیره می‌شوند.
importScripts('idb.js');
const TSETAB_ORIGIN = 'https://khobregan.tsetab.ir';
const TSETAB_PATTERN = TSETAB_ORIGIN + '/*';
const APP_PATTERNS = ['file:///*', 'http://localhost/*', 'http://127.0.0.1/*'];
const LOGIN_URL = TSETAB_ORIGIN + '/#/login';
const TIMEOUT = { PING_BROKER: 3000, NAVIGATE_TO_STRATEGY: 30000, FILL_STRATEGY: 90000, READ_POSITIONS: 90000, OFFSET_POSITIONS: 90000, OPEN_HUD: 15000 };
const LAST_HUD_KEY = 'oy_last_hud_meta';
const PENDING_HUD_KEY = 'oy_pending_open_hud_tab';

const isAppTab = (tab) => { try { const u = new URL(tab && tab.url); return u.protocol === 'file:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')); } catch (e) { return false; } };
const isBrokerTab = (tab) => { try { return !!(tab && tab.url && new URL(tab.url).origin === TSETAB_ORIGIN); } catch (e) { return false; } };
const isExtSender = (sender) => { try { return !!(sender && sender.id === chrome.runtime.id && (!sender.tab || (sender.tab.url && sender.tab.url.startsWith(chrome.runtime.getURL(''))))); } catch (e) { return false; } };
const normSymKey = (s) => String(s == null ? '' : s).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200e\u200f\s]+/g, '')
  .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632);

async function saveLastHudMeta(meta) {
  if (!meta || !Array.isArray(meta.legs) || !meta.legs.length) return;
  try { await chrome.storage.local.set({ [LAST_HUD_KEY]: meta }); } catch (e) {}
}
async function getLastHudMeta() {
  try {
    const o = await chrome.storage.local.get(LAST_HUD_KEY);
    return (o && o[LAST_HUD_KEY]) || null;
  } catch (e) { return null; }
}
async function lookupContractsBySymbol(symbols) {
  const wanted = new Set((Array.isArray(symbols) ? symbols : []).map(normSymKey).filter(Boolean));
  const out = {};
  if (!wanted.size) return out;
  try {
    const today = OY_IDB.todayIso();
    const todayMs = Date.parse(today + 'T00:00:00Z');
    const all = await OY_IDB.getAll('contracts');
    for (const c of all) {
      const k = normSymKey(c && c.symbol);
      if (!k || !wanted.has(k)) continue;
      let days = null;
      if (c.expiry && Number.isFinite(todayMs)) {
        const expMs = Date.parse(String(c.expiry) + 'T00:00:00Z');
        if (Number.isFinite(expMs)) days = Math.max(0, Math.round((expMs - todayMs) / 86400000));
      }
      out[k] = {
        symbol: c.symbol,
        type: c.option_type === 'P' ? 'P' : 'C',
        K: Number(c.strike) || 0,
        size: Number(c.multiplier) || 1000,
        stockName: c.underlying || '',
        expiry: c.expiry || '',
        days
      };
    }
  } catch (e) {}
  return out;
}

if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(async (clickedTab) => {
    try {
      let tab = isBrokerTab(clickedTab) ? clickedTab : await findTab();
      if (!tab) {
        const nt = await chrome.tabs.create({ url: TSETAB_ORIGIN + '/#/stock/derivative/main/strategy-estimation', active: true });
        try {
          if (nt && nt.windowId) await chrome.windows.update(nt.windowId, { focused: true });
          if (chrome.storage && chrome.storage.session && nt) {
            await chrome.storage.session.set({ [PENDING_HUD_KEY]: { tabId: nt.id, at: Date.now() } });
          }
        } catch (e) {}
        return;
      }
      if (!tab.active) { try { await chrome.tabs.update(tab.id, { active: true }); } catch (e) {} }
      try { if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }); } catch (e) {}
      await ensureFreshPage(tab);
      const fallbackMeta = await getLastHudMeta();
      await sendToBroker(tab.id, 'OPEN_HUD', { fallbackMeta });
    } catch (e) {}
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (isAppTab(sender.tab)) {
    handleApp(msg || {}, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: 'INTERNAL_ERROR', message: String(e && e.message || e) }));
    return true;
  }
  if (isExtSender(sender) && msg && msg.type === 'DB_NOTIFY_UPDATED') {
    notifyApps({ type: 'DB_UPDATED', status: msg.status || null, at: Date.now() });
    sendResponse({ ok: true });
    return;
  }
  if (isExtSender(sender) && msg && msg.type === 'RESEARCH_DB_NOTIFY_UPDATED') {
    notifyApps({ type: 'RESEARCH_DB_UPDATED', status: msg.status || null, at: Date.now() });
    sendResponse({ ok: true });
    return;
  }
  if (isBrokerTab(sender.tab) && msg && msg.type === 'BROKER_STATE') {
    notifyApps({ type: 'BROKER_STATE', state: msg.state });
    (async () => {
      try {
        if (chrome.storage && chrome.storage.session && sender.tab && msg.state && !msg.state.isLogin) {
          const obj = await chrome.storage.session.get(PENDING_HUD_KEY);
          const pend = obj && obj[PENDING_HUD_KEY];
          if (pend && pend.tabId === sender.tab.id && (Date.now() - (pend.at || 0)) < 60000) {
            await chrome.storage.session.remove(PENDING_HUD_KEY);
            const fallbackMeta = await getLastHudMeta();
            setTimeout(() => {
              sendToBroker(sender.tab.id, 'OPEN_HUD', { fallbackMeta }).catch(() => {});
            }, 350);
          }
        }
      } catch (e) {}
    })();
    sendResponse({ ok: true });
    return;
  }
  if (isBrokerTab(sender.tab) && msg && msg.type === 'BROKER_SAVE_LAST_HUD') {
    saveLastHudMeta(msg.payload).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (isBrokerTab(sender.tab) && msg && msg.type === 'BROKER_LOOKUP_CONTRACTS') {
    lookupContractsBySymbol(msg.symbols).then((map) => sendResponse({ ok: true, map }), () => sendResponse({ ok: false, map: {} }));
    return true;
  }
  if (isBrokerTab(sender.tab) && msg && msg.type === 'BROKER_LOAD_STRATEGY') {
    (async () => {
      const tabs = await chrome.tabs.query({ url: APP_PATTERNS });
      if (!tabs.length) return { ok: false, error: 'NO_APP_TAB', message: 'تب برنامه آپشن‌یار باز نیست' };
      const results = await Promise.allSettled(
        tabs.map((t) => chrome.tabs.sendMessage(t.id, { type: 'TSETAB_EVENT', event: { type: 'LOAD_STRATEGY_FROM_BROKER', strategy: msg.payload || {} } }))
      );
      const delivered = results.filter((r) => r.status === 'fulfilled' && r.value && r.value.ok).length;
      if (!delivered) return { ok: false, error: 'NO_APP_TAB', message: 'تب برنامه آپشن‌یار پیدا نشد (صفحه برنامه را رفرش کنید)' };
      return { ok: true, delivered };
    })().then(sendResponse, (e) => sendResponse({ ok: false, error: 'RELAY_ERROR', message: String((e && e.message) || e) }));
    return true;
  }
  sendResponse({ ok: false, error: 'SENDER_NOT_ALLOWED' });
});

async function handleApp(msg, sender) {
  switch (msg.type) {
    case 'PING': return { ok: true, pong: true, extensionVersion: chrome.runtime.getManifest().version };
    case 'CHECK_TSETAB': return checkTsetab();
    case 'OPEN_TSETAB': return openTsetab();
    case 'NAVIGATE_TO_STRATEGY': return relay(msg.type, {}, false);
    case 'FILL_STRATEGY': {
      const v = validateFill(msg.payload);
      if (v) return { ok: false, error: 'INVALID_PAYLOAD', message: v };
      if (msg.payload && msg.payload.chartMeta) saveLastHudMeta(msg.payload.chartMeta);
      return relay(msg.type, msg.payload, true);
    }
    case 'READ_POSITIONS': return relay(msg.type, {}, false, true);
    case 'OFFSET_POSITIONS': {
      const v = validateOffset(msg.payload);
      if (v) return { ok: false, error: 'INVALID_PAYLOAD', message: v };
      if (msg.payload && msg.payload.chartMeta) saveLastHudMeta(msg.payload.chartMeta);
      return relay(msg.type, msg.payload, true);
    }
    case 'OPEN_TSETMC': return openTsetmc();
    case 'FETCH_QUEUE': return fetchQueue(false);
    case 'QUEUE_DIAG': return fetchQueue(true, msg.payload && msg.payload.sym);
    case 'FETCH_VOLATILITY_DATA': return fetchVolatilityData(msg.payload || {}, sender && sender.tab && sender.tab.id);
    case 'DB_STATUS': return dbGetStatus();
    case 'FETCH_CHAIN_AND_DAILY': return dbFetchChainAndDaily(msg.payload || {}, sender && sender.tab && sender.tab.id);
    case 'DB_CANCEL': return dbCancelFetch();
    case 'RUN_INITIAL_SCREEN': return dbRunInitialScreen(msg.payload || {});
    case 'GET_SCREEN_RESULTS': return dbGetScreenResults(msg.payload || {});
    case 'OPEN_DB_SYNC': return dbOpenSyncPage();
    case 'ARCHIVE_EXPIRED': return dbArchiveExpired();
    case 'GET_EXPIRED_ARCHIVE': return dbGetExpiredArchive();
    case 'SYNC_MARKET_ARCHIVE': return dbSyncMarketArchive(msg.payload || {});
    case 'BALE_SEND': return baleSend(msg.payload || {});
    case 'SHOW_TARGET_NOTIFICATION': return showTargetNotification(msg.payload || {}, sender);
    case 'LAB_GET_ALL': return labGetAll();
    case 'LAB_UPSERT_BATCH': return labUpsertBatch(msg.payload || {});
    case 'LAB_DELETE_OPPS': return labDeleteOpps(msg.payload || {});
    case 'LAB_CLEAR': return labClearAll();
    case 'OPEN_RESEARCH_DB_SYNC': return labOpenSyncPage();
    default: return { ok: false, error: 'UNKNOWN_MESSAGE_TYPE', message: String(msg.type) };
  }
}

const targetNotifTabs = new Map();
async function showTargetNotification(p, sender) {
  if (!chrome.notifications || typeof chrome.notifications.create !== 'function') {
    return { ok: false, error: 'NO_NOTIF_API', message: 'API اعلان در این مرورگر در دسترس نیست' };
  }
  const title = String((p && p.title) || '🎯 هدف سود رسید').slice(0, 120);
  const message = String((p && p.message) || '').slice(0, 400);
  const contextMessage = String((p && p.contextMessage) || 'اپشن‌یار — رسیدن استراتژی به تارگت سود').slice(0, 120);
  const tag = String((p && p.tag) || ('oy-target-' + Date.now()));
  const posId = String((p && p.posId) || '');
  const tabId = sender && sender.tab ? sender.tab.id : null;
  const windowId = sender && sender.tab ? sender.tab.windowId : null;
  try {
    await new Promise((resolve) => chrome.notifications.clear(tag, () => resolve()));
  } catch (e) {}
  return new Promise((resolve) => {
    try {
      chrome.notifications.create(
        tag,
        {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icon128.png'),
          title,
          message: message || 'سود لحظه‌ای استراتژی به تارگت تعیین‌شده رسید.',
          contextMessage,
          priority: 2,
        },
        (createdId) => {
          const err = chrome.runtime.lastError;
          if (err) {
            resolve({ ok: false, error: 'CREATE_FAILED', message: err.message || 'خطا در نمایش اعلان' });
            return;
          }
          const nid = createdId || tag;
          const info = { tabId, windowId, posId, at: Date.now() };
          targetNotifTabs.set(nid, info);
          try {
            if (chrome.storage && chrome.storage.session) {
              chrome.storage.session.set({ ['oy_tn_' + nid]: info }).catch(() => {});
            }
          } catch (e) {}
          resolve({ ok: true, id: nid });
        }
      );
    } catch (e) {
      resolve({ ok: false, error: 'CREATE_EXCEPTION', message: String((e && e.message) || e) });
    }
  });
}

if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(async (notifId) => {
    try { chrome.notifications.clear(notifId); } catch (e) {}
    let info = targetNotifTabs.get(notifId) || null;
    if (!info && chrome.storage && chrome.storage.session) {
      try {
        const obj = await chrome.storage.session.get('oy_tn_' + notifId);
        info = (obj && obj['oy_tn_' + notifId]) || null;
      } catch (e) {}
    }
    targetNotifTabs.delete(notifId);
    let tabId = info && info.tabId;
    let windowId = info && info.windowId;
    if (!tabId) {
      try {
        const tabs = await chrome.tabs.query({ url: APP_PATTERNS });
        if (tabs.length) { tabId = tabs[0].id; windowId = tabs[0].windowId; }
      } catch (e) {}
    }
    if (windowId) {
      try { await chrome.windows.update(windowId, { focused: true }); } catch (e) {}
    }
    if (tabId) {
      try { await chrome.tabs.update(tabId, { active: true }); } catch (e) {}
      try { await chrome.tabs.sendMessage(tabId, { type: 'TSETAB_EVENT', event: { type: 'FOCUS_JOURNAL_POS', posId: (info && info.posId) || '' } }); } catch (e) {}
    }
  });
}

function validateFill(p) {
  if (!p || typeof p !== 'object') return 'داده‌ی ارسال نامعتبر است';
  if (typeof p.title !== 'string' || p.title.length > 200) return 'عنوان نامعتبر است';
  if (!Array.isArray(p.legs) || p.legs.length < 1 || p.legs.length > 8) return 'تعداد ساق‌ها نامعتبر است';
  for (const l of p.legs) {
    if (!l || typeof l.symbol !== 'string' || !l.symbol.trim() || l.symbol.length > 40) return 'نماد یکی از ساق‌ها نامعتبر است';
    if (l.side !== 'long' && l.side !== 'short') return 'سمت یکی از ساق‌ها نامعتبر است';
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1e9) return 'تعداد یکی از ساق‌ها نامعتبر است';
  }
  if (p.chartMeta !== undefined && p.chartMeta !== null) {
    if (typeof p.chartMeta !== 'object' || Array.isArray(p.chartMeta)) return 'اطلاعات نمودار نامعتبر است';
    if (!Array.isArray(p.chartMeta.legs) || p.chartMeta.legs.length !== p.legs.length) return 'ساق‌های نمودار با ساق‌های سفارش هم‌خوان نیست';
  }
  return '';
}

function validateOffset(p) {
  if (!p || typeof p !== 'object') return 'داده‌ی آفست نامعتبر است';
  if (!Array.isArray(p.legs) || p.legs.length < 1 || p.legs.length > 20) return 'تعداد ساق‌های آفست نامعتبر است';
  for (const l of p.legs) {
    if (!l || typeof l.symbol !== 'string' || !l.symbol.trim() || l.symbol.length > 40) return 'نماد یکی از ساق‌ها نامعتبر است';
    if (l.assetType !== 'S' && l.assetType !== 'O') return 'نوع دارایی یکی از ساق‌ها نامعتبر است';
    if (l.orderSide !== 'buy' && l.orderSide !== 'sell') return 'جهت سفارش یکی از ساق‌ها نامعتبر است';
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1e9) return 'تعداد یکی از ساق‌ها نامعتبر است';
    if (l.price !== undefined && l.price !== null && (!Number.isFinite(Number(l.price)) || Number(l.price) < 0)) return 'قیمت یکی از ساق‌ها نامعتبر است';
  }
  if (p.chartMeta !== undefined && p.chartMeta !== null) {
    if (typeof p.chartMeta !== 'object' || Array.isArray(p.chartMeta)) return 'اطلاعات نمودار نامعتبر است';
    if (!Array.isArray(p.chartMeta.legs) || !p.chartMeta.legs.length) return 'ساق‌های نمودار نامعتبر است';
  }
  return '';
}

async function findTab() {
  const tabs = await chrome.tabs.query({ url: TSETAB_PATTERN });
  if (!tabs.length) return null;
  return tabs.find((t) => t.active) || tabs[0];
}

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('TIMEOUT')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function sendToBroker(tabId, type, payload) {
  try {
    return await withTimeout(chrome.tabs.sendMessage(tabId, { type, payload }), TIMEOUT[type] || 10000);
  } catch (e) {
    const m = String(e && e.message || e);
    if (m === 'TIMEOUT') {
      let trace = null;
      try { const t = await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'GET_TRACE', payload: {} }), 2500); trace = t && t.trace; } catch (e2) {}
      return { ok: false, error: 'TIMEOUT', message: 'کارگزاری در زمان مقرر پاسخ نداد', trace: trace };
    }
    return { ok: false, error: 'BROKER_NOT_LOADED', message: 'افزونه در صفحه‌ی کارگزاری فعال نیست؛ صفحه‌ی کارگزاری را یک بار رفرش کنید (F5)' };
  }
}

async function checkTsetab() {
  const tab = await findTab();
  if (!tab) return { ok: true, connected: false, status: 'NO_TSETAB_TAB', message: 'تب کارگزاری باز نیست' };
  const st = await sendToBroker(tab.id, 'PING_BROKER', {});
  if (!st || st.ok === false) return { ok: true, connected: false, status: 'BROKER_NOT_LOADED', tabId: tab.id, message: (st && st.message) || 'افزونه در صفحه‌ی کارگزاری فعال نیست' };
  return { ok: true, connected: true, status: st.isLogin ? 'LOGIN_REQUIRED' : (st.isStrategy ? 'READY_STRATEGY' : 'READY_OTHER'), tabId: tab.id, url: st.url,
    message: st.isLogin ? 'در انتظار ورود شما' : 'متصل' };
}

async function openTsetab() {
  const tab = await findTab();
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    try { if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }); } catch (e) {}
    return { ok: true, created: false, tabId: tab.id, message: 'تب کارگزاری فعال شد' };
  }
  const nt = await chrome.tabs.create({ url: LOGIN_URL, active: true });
  return { ok: true, created: true, tabId: nt.id, message: 'تب کارگزاری باز شد' };
}

// تب کارگزاری باید فعال باشد؛ تب‌های پس‌زمینه تایمرها را کند می‌کنند
/* اسکریپت قدیمیِ داخل صفحه (بعد از به‌روزرسانی افزونه) نسخه‌ی خود را گزارش نمی‌کند؛ در این حالت صفحه رفرش می‌شود */
async function ensureFreshPage(tab) {
  const want = chrome.runtime.getManifest().version;
  const st = await sendToBroker(tab.id, 'PING_BROKER', {});
  if (st && st.ok !== false && st.ver === want) return true;
  try {
    await chrome.tabs.reload(tab.id);
    await new Promise((res) => { const t0 = Date.now(); const iv = setInterval(async () => { try { const t = await chrome.tabs.get(tab.id); if ((t.status === 'complete' && Date.now() - t0 > 1200) || Date.now() - t0 > 20000) { clearInterval(iv); res(); } } catch (e) { clearInterval(iv); res(); } }, 400); });
    for (let k = 0; k < 20; k++) { await new Promise((r) => setTimeout(r, 500)); const s2 = await sendToBroker(tab.id, 'PING_BROKER', {}); if (s2 && s2.ok !== false && s2.ver === want) return true; }
  } catch (e) {}
  return false;
}

async function relay(type, payload, focus, restoreAfter) {
  const tab = await findTab();
  if (!tab) return { ok: false, error: 'NO_TSETAB_TAB', message: 'تب کارگزاری باز نیست' };
  if (type === 'READ_POSITIONS' || type === 'FILL_STRATEGY' || type === 'OFFSET_POSITIONS') {
    const fresh = await ensureFreshPage(tab);
    if (!fresh) return { ok: false, error: 'BROKER_NOT_LOADED', message: 'صفحه‌ی کارگزاری با نسخه‌ی جدید افزونه هماهنگ نشد؛ آن را دستی رفرش (F5) کنید و دوباره امتحان کنید' };
  }
  let prev = null;
  if (restoreAfter) { const cur = await chrome.tabs.query({ active: true, currentWindow: true }); prev = cur[0] || null; }
  if (!tab.active) { try { await chrome.tabs.update(tab.id, { active: true }); } catch (e) {} }
  if (focus) { try { if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }); } catch (e) {} }
  const res = await sendToBroker(tab.id, type, payload);
  if (restoreAfter && prev && prev.id !== tab.id) { try { await chrome.tabs.update(prev.id, { active: true }); } catch (e) {} }
  return res;
}

async function notifyApps(event) {
  try {
    const tabs = await chrome.tabs.query({ url: APP_PATTERNS });
    tabs.forEach((t) => chrome.tabs.sendMessage(t.id, { type: 'TSETAB_EVENT', event }).catch(() => {}));
  } catch (e) {}
}

/* ---------- صف خرید سهم‌های پایه ----------
   service worker افزونه با host_permissions بدون CORS fetch می‌کند؛ تب پنهان لازم نیست. */
const MW_PATH = '/tsev2/data/MarketWatchPlus.aspx';
/* h=0&r=0 = عکس کامل بازار (مشخصات نمادها + قیمت‌ها + بهترین صف‌ها). مقدار غیرصفر r فقط تغییرات را می‌دهد و بخش‌ها خالی می‌مانند */
const MW_QUERY = '?h=0&r=0';
const MW_SOURCES = ['https://old.tsetmc.com' + MW_PATH, 'https://members.tsetmc.com' + MW_PATH, 'http://old.tsetmc.com' + MW_PATH];
/* ساختار واقعی (از عیب‌یابی): بخش ۲ = ردیف نمادها (۲۶ ستون)، بخش ۳ = بهترین حدها (۸ ستون، ۵ ردیف برای هر نماد) */
const MW_STATIC = { id: 0, isin: 1, symbol: 2, name: 3, first: 5, close: 6, last: 7, low: 11, high: 12, yest: 13 };
/* ترتیب پیش‌فرض ستون‌های بهترین حد؛ در عمل از روی داده‌ها تشخیص داده می‌شود (mwInferBest) */
const MW_BEST_DEFAULT = { buyCount: 3, buyVol: 4, buy: 6, sellCount: 2, sellVol: 5, sell: 7 };
function posNum(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
function mwBuster() { return '&_=' + Date.now() + Math.floor(Math.random() * 1000); }
function mwSections(text) {
  return String(text || '').split('@').map((p, i) => {
    const rows = p.indexOf(';') < 0 ? [] : p.split(';').map((s) => s.trim()).filter(Boolean).map((r) => r.split(','));
    return { i: i, len: p.length, rows: rows };
  });
}
function mwFind(secs) {
  let st = null, bl = null;
  secs.forEach((s) => {
    const r0 = s.rows[0]; if (!r0 || s.rows.length < 50) return;
    if (r0.length >= 22 && /^IR/.test(r0[MW_STATIC.isin])) { if (!st || s.rows.length > st.rows.length) st = s; }
    else if (r0.length === 8) { if (!bl || s.rows.length > bl.rows.length) bl = s; }
  });
  return { st: st, bl: bl };
}
/* تشخیص ستون‌های قیمت/حجم/تعداد در بخش بهترین حدها از روی خود داده (ستون قیمت‌ها نزدیک قیمت دیروز هستند) */
function mwInferBest(all1, yest) {
  const rows1 = all1.filter((r) => yest[r[0]] > 0); /* فقط سهام عادی؛ قیمت اختیارها از دیروز فاصله‌ی زیادی دارد */
  const cols = [2, 3, 4, 5, 6, 7], st = {};
  cols.forEach((c) => { st[c] = { nz: 0, inBand: 0 }; });
  rows1.forEach((r) => cols.forEach((c) => { const v = Number(r[c]); if (!(v > 0)) return; st[c].nz++; const y = yest[r[0]]; if (y > 0 && v >= 0.8 * y && v <= 1.25 * y) st[c].inBand++; }));
  const pc = cols.filter((c) => st[c].nz >= 20 && st[c].inBand / st[c].nz >= 0.85);
  if (pc.length !== 2) return null;
  let lt = 0, gt = 0;
  rows1.forEach((r) => { const a = Number(r[pc[0]]), b = Number(r[pc[1]]); if (a > 0 && b > 0) { if (a < b) lt++; else if (a > b) gt++; } });
  const buy = lt >= gt ? pc[0] : pc[1], sell = buy === pc[0] ? pc[1] : pc[0];
  const rest = cols.filter((c) => c !== buy && c !== sell);
  const mm = (c, p) => rows1.reduce((n, r) => n + ((Number(r[c]) > 0) !== (Number(r[p]) > 0) ? 1 : 0), 0);
  rest.sort((x, y) => (mm(x, buy) - mm(x, sell)) - (mm(y, buy) - mm(y, sell)));
  const sum = (c) => rows1.reduce((n, r) => n + (Number(r[c]) || 0), 0);
  const side = (a, b2) => (sum(a) >= sum(b2) ? { vol: a, count: b2 } : { vol: b2, count: a });
  const bs = side(rest[0], rest[1]), ss = side(rest[2], rest[3]);
  return { buy: buy, sell: sell, buyVol: bs.vol, buyCount: bs.count, sellVol: ss.vol, sellCount: ss.count, inferred: true };
}
async function mwGet(url) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url + MW_QUERY + mwBuster(), { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.length < 10000) throw new Error('پاسخ کوتاه یا نامعتبر است (' + text.length + ' کاراکتر)');
    return text;
  } finally { clearTimeout(to); }
}
function mwBestRank1(f) { const o = []; f.bl.rows.forEach((r) => { if (String(r[1]).trim() === '1') o.push(r); }); return o; }
function mwYest(f) { const y = {}; f.st.rows.forEach((s) => { if (/^IRO\d.{4}0001$/.test(s[MW_STATIC.isin])) y[s[0]] = posNum(s[MW_STATIC.yest]); }); return y; }
function mwBand(s, yest, up) { /* سقف/کف مجاز: ستون ۱۹ و ۲۰ ردیف نماد (طبق نمونه‌ی واقعی)؛ فقط اگر در بازه‌ی منطقی قیمت دیروز باشد */
  const v = posNum(s[up ? 19 : 20]);
  return v > 0 && (up ? (v > yest * 1.005 && v <= yest * 1.3) : (v < yest * 0.995 && v >= yest * 0.7)) ? v : 0;
}
function mwDiagOf(src, text) {
  const secs = mwSections(text), f = mwFind(secs);
  const fmt = (r) => (r || []).slice(0, 45).map((v, k) => k + '=' + v).join(' | ');
  let cols = null, stock = null, withBand = 0;
  if (f.st && f.bl) {
    cols = mwInferBest(mwBestRank1(f), mwYest(f));
    stock = f.st.rows.find((s) => /^IRO\d.{4}0001$/.test(s[MW_STATIC.isin]));
    f.st.rows.forEach((s) => { if (/^IRO\d.{4}0001$/.test(s[MW_STATIC.isin]) && mwBand(s, posNum(s[MW_STATIC.yest]), true)) withBand++; });
  }
  return { src: src, ok: true, length: text.length, head: text.slice(0, 160), found: { static: f.st ? f.st.i : null, best: f.bl ? f.bl.i : null }, bestCols: cols || 'تشخیص ناموفق؛ پیش‌فرض: ' + JSON.stringify(MW_BEST_DEFAULT),
    stockSample: fmt(stock), stocksWithBand: withBand,
    secs: secs.map((s) => ({ i: s.i, len: s.len, rows: s.rows.length, fields: s.rows[0] ? s.rows[0].length : 0, first: fmt(s.rows[0]), second: fmt(s.rows[1]) })) };
}
/* بررسی یک نماد: داده‌ی خام، سقف/کف مجاز و دلیل پذیرفته‌شدن یا رد شدن توسط فیلتر صف */
function mwNormSym(s) { return String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s]/g, '').toLowerCase(); }
function mwSymInfo(text, sym) {
  const f = mwFind(mwSections(text)); if (!f.st || !f.bl) return { found: false, why: 'ساختار داده ناشناخته' };
  const k = mwNormSym(sym), s = f.st.rows.find((r) => mwNormSym(r[MW_STATIC.symbol]) === k);
  if (!s) return { found: false, why: 'نماد در بخش نمادهای داده‌ی بورس پیدا نشد' };
  const yest = mwYest(f), r1 = mwBestRank1(f), C = mwInferBest(r1, yest) || MW_BEST_DEFAULT, id = s[0];
  const rows = f.bl.rows.filter((r) => r[0] === id), best = rows.find((r) => String(r[1]).trim() === '1');
  const y = posNum(s[MW_STATIC.yest]), raw19 = s[19], raw20 = s[20], tmax = y ? mwBand(s, y, true) : 0;
  const bid = best ? posNum(best[C.buy]) : 0, ask = best ? posNum(best[C.sell]) : 0, why = [];
  if (!best) why.push('ردیف «بهترین حد ۱» برای این نماد در داده نبود');
  if (best && !(bid > 0)) why.push('خریدار (بهترین حد ۱) صفر است');
  if (!(y > 0)) why.push('قیمت دیروز در داده نیست');
  if (y > 0 && !(tmax > 0)) why.push('سقف مجاز (ستون ۱۹ = ' + raw19 + ') در بازه‌ی منطقی نسبت به قیمت دیروز (' + y + ') نیست');
  if (ask > 0 && !(tmax > 0 && ask > tmax)) why.push('قیمت فروش (' + ask + ') از سقف مجاز (' + (tmax || 'نامشخص') + ') بیشتر نیست');
  return { found: true, id: id, isin: s[MW_STATIC.isin], symbol: s[MW_STATIC.symbol], name: s[MW_STATIC.name], yest: y, col19: raw19, col20: raw20, tmax: tmax, pmin: y ? mwBand(s, y, false) : 0, last: posNum(s[MW_STATIC.last]), bid: bid, ask: ask, bestRaw: best ? best.slice(0, 12).join(' | ') : '', passExt: why.length === 0, why: why };
}
function mwBuild(text) {
  const f = mwFind(mwSections(text));
  if (!f.st || !f.bl) return { error: 'ساختار ناشناخته (بخش ' + (f.st ? '' : 'نمادها ') + (f.bl ? '' : 'بهترین حدها ') + 'پیدا نشد)' };
  const yest = mwYest(f), r1 = mwBestRank1(f), C = mwInferBest(r1, yest) || MW_BEST_DEFAULT;
  const best = {}; r1.forEach((r) => { best[r[0]] = r; });
  const out = [];
  f.st.rows.forEach((s) => {
    const b = best[s[0]]; if (!b) return;
    const bid = posNum(b[C.buy]), ask = posNum(b[C.sell]);
    if (!(bid > 0)) return;
    const y = posNum(s[MW_STATIC.yest]);
    const tmax = y ? mwBand(s, y, true) : 0;
    /* فروشنده‌ی خارج از بازه‌ی مجاز روز (قیمت فروش > سقف) سفارش قابل تطبیق نیست؛ صف خرید شناخته می‌شود */
    if (ask > 0 && !(tmax > 0 && ask > tmax)) return;
    out.push({ ask: ask > 0 ? ask : 0, id: String(s[MW_STATIC.id] || '').trim(), isin: s[MW_STATIC.isin], symbol: String(s[MW_STATIC.symbol] || '').trim(), name: String(s[MW_STATIC.name] || '').trim(), bid: bid, bidVol: posNum(b[C.buyVol]),
      tmax: tmax, pmin: y ? mwBand(s, y, false) : 0, last: posNum(s[MW_STATIC.last]), yest: y });
  });
  return { rows: out, total: f.st.rows.length, cols: C };
}
async function fetchQueue(diag, sym) {
  const errors = [], diags = [];
  for (const src of MW_SOURCES) {
    const host = src.replace(/\/tsev2.*/, '');
    let text;
    try { text = await mwGet(src); } catch (e) { const m = String(e && e.name === 'AbortError' ? 'مهلت دریافت تمام شد' : (e && e.message) || e); errors.push(host + ': ' + m); diags.push({ src: src, ok: false, error: m }); continue; }
    if (diag) { const d = mwDiagOf(src, text); if (sym) d.symInfo = mwSymInfo(text, sym); diags.push(d); continue; }
    const r = mwBuild(text);
    if (r.error) { errors.push(host + ': ' + r.error); continue; }
    return { ok: true, rows: r.rows, total: r.total, source: host, cols: r.cols, at: Date.now() };
  }
  if (diag) return { ok: true, diag: true, static: MW_STATIC, sources: diags };
  return { ok: false, error: 'FETCH_FAILED', message: errors.join(' ؛ ') + ' — «عیب‌یابی ستون‌ها» را بزنید (فیلترشکن خاموش باشد)' };
}

async function openTsetmc() {
  const tabs = await chrome.tabs.query({ url: 'https://members.tsetmc.com/*' });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    try { if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true }); } catch (e) {}
    return { ok: true, created: false, message: 'تب بورس فعال شد' };
  }
  const nt = await chrome.tabs.create({ url: 'https://members.tsetmc.com/Loader.aspx?ParTree=15', active: true });
  return { ok: true, created: true, tabId: nt.id, message: 'تب بورس باز شد' };
}


/* ارسال پیام به بله از طریق افزونه (بدون محدودیت CORS مرورگر). توکن و شناسه فقط برای همین درخواست استفاده می‌شوند و ذخیره نمی‌شوند. */
async function baleSend(p) {
  const token = String((p && p.token) || '').trim();
  const chat = String((p && p.chat) || '').trim();
  const text = String((p && p.text) || '');
  if (!token || !chat) return { ok: false, message: 'توکن یا شناسه چت خالی است' };
  if (!/^[0-9]{4,20}:[A-Za-z0-9_-]{10,120}$/.test(token)) {
    return { ok: false, message: 'فرمت توکن بات بله نامعتبر است' };
  }
  if (!text.trim()) return { ok: false, message: 'متن پیام خالی است' };
  try {
    const url = 'https://tapi.bale.ai/bot' + token + '/sendMessage';
    const body = new URLSearchParams(); body.set('chat_id', chat); body.set('text', text.slice(0, 4096));
    const call = async (init) => { const r = await fetch(url, init); let j = null; try { j = await r.json(); } catch (e) {} return { r, j }; };
    let x = await call({ method: 'POST', body });
    if (x.j && x.j.ok) return { ok: true };
    if (/INVALID_REQUEST/i.test(String((x.j && x.j.description) || ''))) {
      x = await call({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: /^-?\d+$/.test(chat) ? Number(chat) : chat, text: text.slice(0, 4096) }) });
      if (x.j && x.j.ok) return { ok: true };
    }
    return { ok: false, status: x.r.status, message: (x.j && (x.j.description || x.j.error_code)) ? String(x.j.description || x.j.error_code) : ('HTTP ' + x.r.status) };
  } catch (e) { return { ok: false, message: 'ارتباط با بله ممکن نشد: ' + ((e && e.message) || e) }; }
}

/* ---------- نگهبان Service Worker هنگام دریافت‌های طولانی (chrome.alarms + heartbeat) ---------- */
let oyKeepAliveCount = 0;
let oyKeepAliveTimer = null;
if (typeof chrome !== 'undefined' && chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === 'oy_keepalive' && oyKeepAliveCount > 0) {
      try { chrome.runtime.getPlatformInfo().catch(() => {}); } catch (e) {}
    }
  });
}
function oyStartKeepAlive() {
  oyKeepAliveCount++;
  if (oyKeepAliveCount === 1) {
    try {
      if (chrome.alarms && chrome.alarms.create) {
        chrome.alarms.create('oy_keepalive', { periodInMinutes: 0.4 });
      }
    } catch (e) {}
    if (!oyKeepAliveTimer) {
      oyKeepAliveTimer = setInterval(() => {
        try { chrome.runtime.getPlatformInfo().catch(() => {}); } catch (e) {}
      }, 20000);
    }
  }
}
function oyStopKeepAlive() {
  oyKeepAliveCount = Math.max(0, oyKeepAliveCount - 1);
  if (oyKeepAliveCount === 0) {
    if (oyKeepAliveTimer) { clearInterval(oyKeepAliveTimer); oyKeepAliveTimer = null; }
    try {
      if (chrome.alarms && chrome.alarms.clear) {
        chrome.alarms.clear('oy_keepalive').catch(() => {});
      }
    } catch (e) {}
  }
}

/* ---------- داده‌های تاریخی شاخص و سهام پایه برای محاسبه‌ی نوسان و روند ---------- */
const VOL_INDEX_URL = 'https://cdn.tsetmc.com/api/Index/GetIndexB2History/32097828799138957';
const volSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function notifyAppTab(tabId, event) {
  if (tabId) {
    try { await chrome.tabs.sendMessage(tabId, { type: 'TSETAB_EVENT', event }); return; } catch (e) {}
  }
  await notifyApps(event);
}
async function volFetchJson(url, ms) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), ms || 12000);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(to); }
}
async function fetchVolatilityData(p, tabId) {
  oyStartKeepAlive();
  try {
    const days = Math.min(600, Math.max(120, Number(p && p.days) || 420));
    const delayMs = Math.min(1500, Math.max(80, Number(p && p.delayMs) || 180));
    const runId = String((p && p.runId) || '');
    const rawList = Array.isArray(p && p.stocks) ? p.stocks : [];
    const valid = [];
    const seen = {};
    rawList.forEach((s) => {
      const code = String((s && s.code) || '').trim();
      if (!/^\d+$/.test(code) || seen[code]) return;
      seen[code] = true;
      valid.push({ sym: String((s && s.sym) || code), code });
    });
    let idxRows = [];
    try {
      const j = await volFetchJson(VOL_INDEX_URL, 15000);
      const list = Array.isArray(j && j.indexB2) ? j.indexB2 : [];
      idxRows = list
        .map((r) => [Number(r.dEven) || 0, Number(r.xNivInuClMresIbs) || 0])
        .filter((r) => r[0] > 0 && r[1] > 0)
        .sort((a, b) => a[0] - b[0])
        .slice(-days);
      if (!idxRows.length) throw new Error('داده‌ی شاخص کل خالی بود');
      notifyAppTab(tabId, { type: 'VOL_PROGRESS', runId, phase: 'index', done: 0, total: valid.length, ok: true });
    } catch (e) {
      return { ok: false, error: 'INDEX_FETCH_FAILED', message: 'خطا در دریافت تاریخچه‌ی شاخص کل: ' + (e && e.name === 'AbortError' ? 'مهلت تمام شد' : (e && e.message) || e) };
    }
    const stocks = {};
    const errors = [];
    for (let i = 0; i < valid.length; i++) {
      const item = valid[i];
      let ok = false, errMsg = '';
      try {
        const j = await volFetchJson('https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/' + item.code + '/0', 12000);
        const list = Array.isArray(j && j.closingPriceDaily) ? j.closingPriceDaily : [];
        const rows = list
          .map((r) => {
            const cl = Number(r.pClosing) || 0;
            const lt = Number(r.pDrCotVal) || cl;
            return [Number(r.dEven) || 0, cl, Number(r.qTotTran5J) || 0, lt];
          })
          .filter((r) => r[0] > 0 && r[1] > 0)
          .sort((a, b) => a[0] - b[0])
          .slice(-days);
        if (rows.length) { stocks[item.code] = rows; ok = true; }
        else { errMsg = 'سابقه‌ی قیمت خالی است'; errors.push({ sym: item.sym, code: item.code, error: errMsg }); }
      } catch (e) {
        errMsg = e && e.name === 'AbortError' ? 'مهلت تمام شد' : String((e && e.message) || e);
        errors.push({ sym: item.sym, code: item.code, error: errMsg });
      }
      notifyAppTab(tabId, { type: 'VOL_PROGRESS', runId, phase: 'stock', done: i + 1, total: valid.length, sym: item.sym, code: item.code, ok, error: errMsg });
      if (i < valid.length - 1) await volSleep(delayMs);
    }
    return { ok: true, at: Date.now(), index: idxRows, stocks, errors };
  } finally {
    oyStopKeepAlive();
  }
}

/* ---------- پایگاه‌داده قراردادهای آپشن (IndexedDB) + غربالگری اولیه نقدشوندگی ---------- */
const OPT_MARKET_URL = 'https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch/0';
const SW_INSTANCE_ID = 'sw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
const SESSION_FETCH_KEY = 'oy_db_fetch_state';
let dbFetchInFlight = false;
let dbCancelRequested = false;

async function getSessionFetchState() {
  try {
    if (chrome.storage && chrome.storage.session) {
      const obj = await chrome.storage.session.get(SESSION_FETCH_KEY);
      return (obj && obj[SESSION_FETCH_KEY]) || null;
    }
  } catch (e) {}
  return null;
}
async function setSessionFetchState(val) {
  try {
    if (chrome.storage && chrome.storage.session) {
      await chrome.storage.session.set({ [SESSION_FETCH_KEY]: val });
    }
  } catch (e) {}
}
async function clearSessionFetchState() {
  try {
    if (chrome.storage && chrome.storage.session) {
      await chrome.storage.session.remove(SESSION_FETCH_KEY);
    }
  } catch (e) {}
}

async function isLiveFetchRunning() {
  if (dbFetchInFlight) return true;
  const sess = await getSessionFetchState();
  if (sess && sess.inFlight) {
    if (sess.pid && sess.pid !== SW_INSTANCE_ID) {
      // Service Worker پس از توقف قبلی دوباره راه‌اندازی شده؛ قفل قدیمی پاک می‌شود
      await clearSessionFetchState();
      return false;
    }
    return true;
  }
  return false;
}

async function dbGetStatus() {
  const [status, inFlight] = await Promise.all([OY_IDB.getStats(), isLiveFetchRunning()]);
  return { ok: true, status, inFlight };
}

async function dbCancelFetch() {
  const running = await isLiveFetchRunning();
  if (!running) return { ok: true, wasRunning: false };
  dbCancelRequested = true;
  const sess = await getSessionFetchState();
  if (sess && sess.inFlight) {
    await setSessionFetchState(Object.assign({}, sess, { cancelRequested: true }));
  }
  return { ok: true, wasRunning: true, message: 'درخواست توقف ثبت شد؛ پس از تکمیل درخواست جاری متوقف می‌شود.' };
}

async function dbOpenSyncPage() {
  const url = chrome.runtime.getURL('db-sync.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    try { if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true }); } catch (e) {}
    return { ok: true, created: false, tabId: tabs[0].id };
  }
  const nt = await chrome.tabs.create({ url, active: true });
  return { ok: true, created: true, tabId: nt.id };
}

async function dbFetchWithRetry(url, timeoutMs) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await volFetchJson(url, timeoutMs || 15000);
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await volSleep(350);
    }
  }
  throw lastErr;
}

function dbParseChainRows(raw) {
  const contracts = [];
  const underlyingsMap = new Map();
  let calls = 0, puts = 0, skipped = 0;
  const now = Date.now();
  const today = OY_IDB.todayIso();
  for (const r of raw) {
    if (!r || typeof r !== 'object') { skipped++; continue; }
    const strike = Number(r.strikePrice) || 0;
    const expiry = OY_IDB.cleanDate(r.endDate);
    const multiplier = Number(r.contractSize) || 1000;
    const uid = r.uaInsCode != null ? String(r.uaInsCode).trim() : '';
    const uname = r.lval30_UA != null ? String(r.lval30_UA).trim() : '';
    if (uid && uname && !underlyingsMap.has(uid)) {
      underlyingsMap.set(uid, { id: uid, symbol: uname });
    }
    let anyRow = false;
    for (const [typ, suf] of [['C', '_C'], ['P', '_P']]) {
      const oid = r['insCode' + suf] != null ? String(r['insCode' + suf]).trim() : '';
      const sym = r['lVal18AFC' + suf] != null ? String(r['lVal18AFC' + suf]).trim() : '';
      if (!oid || !sym || !expiry || !(strike > 0) || !uid || !uname) continue;
      anyRow = true;
      if (typ === 'C') calls++; else puts++;
      const lp = Number(r['pDrCotVal' + suf]) || 0;
      const cp = Number(r['pClosing' + suf]) || 0;
      contracts.push({
        option_id: oid,
        symbol: sym,
        underlying: uname,
        option_type: typ,
        strike,
        expiry,
        multiplier,
        underlying_id: uid,
        last_price: lp,
        close_price: cp,
        last_date: (lp > 0 || cp > 0) ? today : '',
        updated_at: now,
        fetched_at: now,
      });
    }
    if (!anyRow) skipped++;
  }
  return { contracts, underlyings: Array.from(underlyingsMap.values()), calls, puts, skipped };
}

async function dbArchiveExpired() {
  const res = await OY_IDB.archiveExpired();
  const status = await OY_IDB.getStats();
  return Object.assign({ ok: true }, res, { status });
}

async function dbGetExpiredArchive() {
  const [archive, status] = await Promise.all([
    OY_IDB.getAll('expired_archive'),
    OY_IDB.getStats(),
  ]);
  return { ok: true, archive, status };
}

async function dbSyncMarketArchive(p) {
  const list = Array.isArray(p && p.items) ? p.items : [];
  const today = OY_IDB.todayIso();
  if (list.length) {
    const existing = await OY_IDB.getAll('contracts');
    const byId = new Map();
    for (const c of existing) byId.set(String(c.option_id), c);
    const upserts = [];
    const now = Date.now();
    for (const it of list) {
      if (!it || !it.ic || !it.t || it.ty === 'S') continue;
      const oid = String(it.ic).trim();
      const exp = OY_IDB.cleanDate(it.e);
      if (!oid || !exp) continue;
      const prev = byId.get(oid);
      const lp = Number(it.l) || 0;
      const cp = Number(it.c) || 0;
      upserts.push({
        option_id: oid,
        symbol: String(it.t).trim(),
        underlying: String(it.u || (prev && prev.underlying) || '').trim(),
        option_type: it.ty === 'P' ? 'P' : 'C',
        strike: Number(it.k) || (prev ? Number(prev.strike) || 0 : 0),
        expiry: exp,
        multiplier: Number(it.cs) || (prev ? Number(prev.multiplier) || 1000 : 1000),
        underlying_id: String(it.uc || (prev && prev.underlying_id) || '').trim(),
        last_price: lp > 0 ? lp : (prev ? Number(prev.last_price) || 0 : 0),
        close_price: cp > 0 ? cp : (prev ? Number(prev.close_price) || 0 : 0),
        last_date: (lp > 0 || cp > 0) ? today : ((prev && prev.last_date) || ''),
        updated_at: now,
        fetched_at: now,
      });
    }
    if (upserts.length) {
      await OY_IDB.putMany('contracts', upserts);
    }
  }
  const res = await OY_IDB.archiveExpired();
  const [archive, status] = await Promise.all([
    OY_IDB.getAll('expired_archive'),
    OY_IDB.getStats(),
  ]);
  return Object.assign({ ok: true }, res, { archive, status });
}

function dbParseDailyList(stockId, json) {
  const list = Array.isArray(json && json.closingPriceDaily) ? json.closingPriceDaily : [];
  const out = [];
  let maxDate = '';
  const fetchedAt = Date.now();
  for (const r of list) {
    const td = OY_IDB.cleanDate(r && r.dEven);
    if (!td) continue;
    const closePx = Number(r.pClosing) || 0;
    const lastPx = Number(r.pDrCotVal) || closePx;
    const openPx = Number(r.priceFirst ?? r.pOpen ?? r.priceYesterday) || lastPx || closePx;
    const highPx = Number(r.priceMax ?? r.pMax) || Math.max(openPx, closePx, lastPx);
    const lowPx = Number(r.priceMin ?? r.pMin) || Math.min(openPx || closePx, closePx || openPx);
    const vol = Number(r.qTotTran5J ?? r.pMeOfShares) || 0;
    const trd = Math.round(Number(r.zTotTran) || 0);
    const val = Number(r.qTotCap ?? r.pMeOfValue ?? r.qTotCap5J) || 0;
    if (!(closePx > 0 || lastPx > 0 || vol > 0)) continue;
    if (td > maxDate) maxDate = td;
    out.push({
      stock_id: stockId,
      trade_date: td,
      open_price: openPx,
      high_price: highPx,
      low_price: lowPx,
      close_price: closePx || lastPx,
      last_price: lastPx,
      volume: vol,
      trade_count: trd,
      trade_value: val,
      fetched_at: fetchedAt,
    });
  }
  return { rows: out, maxDate };
}

async function dbFetchChainAndDaily(p, tabId) {
  if (await isLiveFetchRunning()) {
    return { ok: false, error: 'BUSY', message: 'فرآیند دریافت قبلی هنوز در حال اجراست.' };
  }
  const runId = String((p && p.runId) || ('db_' + Date.now()));
  dbFetchInFlight = true;
  dbCancelRequested = false;
  oyStartKeepAlive();
  await setSessionFetchState({ inFlight: true, pid: SW_INSTANCE_ID, runId, startedAt: Date.now(), cancelRequested: false });
  const mode = (p && (p.mode === 'incremental' || p.mode === 'chainOnly')) ? p.mode : 'full';
  const delayMs = Math.min(1000, Math.max(60, Number(p && p.delayMs) || 120));
  const concurrency = Math.min(3, Math.max(1, Number(p && p.concurrency) || 2));

  try {
    notifyAppTab(tabId, { type: 'DB_PROGRESS', runId, phase: 'chain_start' });
    const mwJson = await dbFetchWithRetry(OPT_MARKET_URL, 18000);
    const raw = Array.isArray(mwJson) ? mwJson : (mwJson && mwJson.instrumentOptMarketWatch);
    if (!Array.isArray(raw) || !raw.length) {
      throw new Error('پاسخ زنجیره اختیار از TSETMC خالی یا نامعتبر بود');
    }

    const parsed = dbParseChainRows(raw);
    const prevContracts = await OY_IDB.getAll('contracts');
    const prevMap = new Map();
    for (const pc of prevContracts) prevMap.set(String(pc.option_id), pc);
    for (const c of parsed.contracts) {
      const prev = prevMap.get(c.option_id);
      if (prev) {
        if (!(c.last_price > 0) && prev.last_price > 0) c.last_price = prev.last_price;
        if (!(c.close_price > 0) && prev.close_price > 0) c.close_price = prev.close_price;
        if (!c.last_date && prev.last_date) c.last_date = prev.last_date;
        if (prev.fetched_at && prev.fetched_at > (c.fetched_at || 0)) c.fetched_at = prev.fetched_at;
      }
    }
    await OY_IDB.putMany('contracts', parsed.contracts);
    const archRes = await OY_IDB.archiveExpired();
    await OY_IDB.setMeta('lastChainAt', Date.now());
    notifyAppTab(tabId, {
      type: 'DB_PROGRESS',
      runId,
      phase: 'chain',
      calls: parsed.calls,
      puts: parsed.puts,
      contracts: parsed.contracts.length,
      underlyings: parsed.underlyings.length,
      archivedNow: archRes.archivedNow,
    });

    if (mode === 'chainOnly') {
      const status = await OY_IDB.getStats();
      return {
        ok: true,
        mode,
        cancelled: false,
        calls: parsed.calls,
        puts: parsed.puts,
        contracts: parsed.contracts.length,
        underlyings: parsed.underlyings.length,
        archivedNow: archRes.archivedNow,
        deletedDailyStocks: archRes.deletedDailyStocks,
        dailyRows: 0,
        status,
      };
    }

    // سهم‌های پایه در ابتدا، سپس قراردادهای آپشن (کال و پوت)
    const queue = [];
    const seenIds = new Set();
    for (const u of parsed.underlyings) {
      if (!seenIds.has(u.id)) {
        seenIds.add(u.id);
        queue.push({ id: u.id, symbol: u.symbol, kind: 'U' });
      }
    }
    for (const c of parsed.contracts) {
      if (!seenIds.has(c.option_id)) {
        seenIds.add(c.option_id);
        queue.push({ id: c.option_id, symbol: c.symbol, kind: c.option_type });
      }
    }

    let latestMarketDate = '';
    if (mode === 'incremental' && parsed.underlyings.length) {
      // با خواندن اولین سهم پایه، آخرین روز کاری واقعی بورس مشخص می‌شود (مناسب روزهای تعطیل)
      const probe = parsed.underlyings[0];
      try {
        const j0 = await dbFetchWithRetry('https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/' + probe.id + '/0', 14000);
        const d0 = dbParseDailyList(probe.id, j0);
        if (d0.rows.length) {
          await OY_IDB.putMany('daily_prices', d0.rows);
          latestMarketDate = d0.maxDate;
        }
      } catch (e) {}
    }

    const rawChecked = (await OY_IDB.getMeta('dailyCheckedDates')) || {};
    const checkedMap = (rawChecked && typeof rawChecked === 'object') ? Object.assign({}, rawChecked) : {};
    // پاک‌سازی نمادهای قدیمی/منقضی از نقشه بررسی
    for (const k of Object.keys(checkedMap)) {
      if (!seenIds.has(k)) delete checkedMap[k];
    }

    let cursor = 0;
    let done = 0;
    let totalRows = 0;
    let skippedFresh = 0;
    const errors = [];
    const total = queue.length;

    const contractMap = new Map();
    for (const c of parsed.contracts) contractMap.set(c.option_id, c);
    const updatedContracts = [];

    async function worker() {
      while (true) {
        if (dbCancelRequested) break;
        const idx = cursor++;
        if (idx >= total) break;
        const item = queue[idx];
        let ok = false;
        let errMsg = '';
        let nRows = 0;
        let skipped = false;

        if (mode === 'incremental' && latestMarketDate) {
          try {
            const lastSaved = await OY_IDB.getLastDailyDate(item.id);
            const lastChecked = checkedMap[item.id] || '';
            if ((lastSaved && lastSaved >= latestMarketDate) || (lastChecked && lastChecked >= latestMarketDate)) {
              ok = true;
              skipped = true;
              skippedFresh++;
            }
          } catch (e) {}
        }

        if (!skipped) {
          try {
            const j = await dbFetchWithRetry('https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/' + item.id + '/0', 14000);
            const res = dbParseDailyList(item.id, j);
            if (latestMarketDate) checkedMap[item.id] = latestMarketDate;
            if (res.rows.length) {
              await OY_IDB.putMany('daily_prices', res.rows);
              nRows = res.rows.length;
              totalRows += nRows;
              ok = true;
              if (item.kind !== 'U') {
                const cObj = contractMap.get(item.id);
                if (cObj) {
                  const lastR = res.rows.reduce((best, r) => (!best || r.trade_date > best.trade_date ? r : best), null);
                  if (lastR) {
                    let changed = false;
                    if (!(cObj.last_price > 0) && lastR.last_price > 0) { cObj.last_price = lastR.last_price; changed = true; }
                    if (!(cObj.close_price > 0) && lastR.close_price > 0) { cObj.close_price = lastR.close_price; changed = true; }
                    if (!cObj.last_date && lastR.trade_date) { cObj.last_date = lastR.trade_date; changed = true; }
                    if (changed) { cObj.fetched_at = Date.now(); updatedContracts.push(cObj); }
                  }
                }
              }
            } else {
              errMsg = 'بدون سابقه';
              errors.push({ symbol: item.symbol, id: item.id, error: errMsg });
            }
          } catch (e) {
            errMsg = (e && e.name === 'AbortError') ? 'مهلت تمام شد' : String((e && e.message) || e);
            errors.push({ symbol: item.symbol, id: item.id, error: errMsg });
          }
          if (!dbCancelRequested) await volSleep(delayMs);
        }

        done++;
        notifyAppTab(tabId, {
          type: 'DB_PROGRESS',
          runId,
          phase: 'daily',
          done,
          total,
          sym: item.symbol,
          code: item.id,
          kind: item.kind,
          rows: nRows,
          skipped,
          ok,
          error: errMsg,
        });
      }
    }

    const workers = [];
    for (let w = 0; w < concurrency; w++) workers.push(worker());
    await Promise.all(workers);

    await OY_IDB.setMeta('dailyCheckedDates', checkedMap);
    if (updatedContracts.length) {
      await OY_IDB.putMany('contracts', updatedContracts);
    }
    await OY_IDB.setMeta('lastDailyAt', Date.now());
    const status = await OY_IDB.getStats();
    return {
      ok: true,
      mode,
      cancelled: dbCancelRequested,
      calls: parsed.calls,
      puts: parsed.puts,
      contracts: parsed.contracts.length,
      underlyings: parsed.underlyings.length,
      archivedNow: archRes.archivedNow,
      deletedDailyStocks: archRes.deletedDailyStocks,
      instrumentsTotal: total,
      processed: done,
      skippedFresh,
      dailyRowsWritten: totalRows,
      errors: errors.slice(0, 100),
      errorCount: errors.length,
      status,
    };
  } catch (e) {
    return {
      ok: false,
      error: 'DB_FETCH_FAILED',
      message: (e && e.message) || String(e),
    };
  } finally {
    dbFetchInFlight = false;
    dbCancelRequested = false;
    oyStopKeepAlive();
    await clearSessionFetchState();
  }
}

function oyPstdev(arr) {
  const n = arr.length;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / n);
}

function oyMedian(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function oyLiquidityScore(meanVol, meanTrades, meanValRials, stability, medianVol) {
  const tradePart = Math.min(1, Math.log10(1 + Math.max(0, meanTrades || 0)) / Math.log10(1 + 50)) * 35;
  const stabPart = Math.min(1, Math.max(0, stability || 0)) * 25;
  const contRatio = (meanVol > 0 && medianVol != null) ? Math.min(1, Math.max(0, medianVol / meanVol)) : 0;
  const contPart = contRatio * 20;
  const valMToman = Math.max(0, (meanValRials || 0) / 1e7);
  const valPart = Math.min(1, Math.log10(1 + valMToman) / Math.log10(1 + 200)) * 10;
  const volPart = Math.min(1, Math.log10(1 + Math.max(0, meanVol || 0)) / Math.log10(1 + 2000)) * 10;
  return Math.round((tradePart + stabPart + contPart + valPart + volPart) * 10) / 10;
}

function oyCutoffIso(tradeDateIso, days) {
  if (!days || days <= 0 || !tradeDateIso) return '';
  const ms = Date.parse(tradeDateIso.slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(ms)) return '';
  const d = new Date(ms - (Math.max(1, Math.round(days)) - 1) * 86400000);
  return d.toISOString().slice(0, 10);
}

function oyDiffCalDays(startIso, endIso) {
  if (!startIso || !endIso) return 1;
  const s = Date.parse(startIso.slice(0, 10) + 'T00:00:00Z');
  const e = Date.parse(endIso.slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(s) || !isFinite(e) || e < s) return 1;
  return Math.max(1, Math.round((e - s) / 86400000) + 1);
}

function oyFinite(v, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  return isFinite(n) ? n : def;
}

async function dbRunInitialScreen(p) {
  const cleanP = {};
  if (p && typeof p === 'object') {
    for (const k of Object.keys(p)) {
      if (p[k] !== null && p[k] !== undefined) cleanP[k] = p[k];
    }
  }
  const lookbackDays = Math.max(0, Math.round(oyFinite(cleanP.lookbackDays, 30)));
  const avgByTradedDays = (cleanP.avgByTradedDays !== undefined) ? Boolean(cleanP.avgByTradedDays) : true;
  const cfg = {
    tradeDate: typeof cleanP.tradeDate === 'string' ? cleanP.tradeDate : '',
    lookbackDays,
    avgByTradedDays,
    uLookbackDays: Math.max(0, Math.round(oyFinite(cleanP.uLookbackDays, lookbackDays))),
    uMinStability: oyFinite(cleanP.uMinStability, 0.3),
    uMinSigma: oyFinite(cleanP.uMinSigma, 0.005),
    uMaxSigma: oyFinite(cleanP.uMaxSigma, 0.06),
    uMinVolume: Math.max(0, oyFinite(cleanP.uMinVolume, 50000)),
    uMinTrades: Math.max(0, oyFinite(cleanP.uMinTrades, 20)),
    uLowPct: Math.min(0.9, Math.max(0, oyFinite(cleanP.uLowPct, 0))),
    cMinVolume: oyFinite(cleanP.cMinVolume, 100),
    cMinTrades: oyFinite(cleanP.cMinTrades, 5),
    cMinStability: oyFinite(cleanP.cMinStability, 0.5),
    cMinSigma: oyFinite(cleanP.cMinSigma, 0.005),
    cMinScore: oyFinite(cleanP.cMinScore, 40),
    cMinValue: Math.max(0, oyFinite(cleanP.cMinValue, 0)),
    cMinDays: Math.max(0, Math.round(oyFinite(cleanP.cMinDays, 0))),
    optionTypes: typeof cleanP.optionTypes === 'string' ? cleanP.optionTypes : 'ALL',
    respectUnderlyingScreen: cleanP.respectUnderlyingScreen !== undefined ? Boolean(cleanP.respectUnderlyingScreen) : true,
  };

  const contracts = await OY_IDB.getAll('contracts');
  if (!contracts.length) {
    return { ok: false, error: 'NO_CONTRACTS', message: 'ابتدا زنجیره قراردادها را دریافت کنید یا از optionyar.db بخوانید.' };
  }

  const underlyingsMap = new Map();
  for (const c of contracts) {
    if (c.underlying_id && c.underlying && !underlyingsMap.has(c.underlying)) {
      underlyingsMap.set(c.underlying, c.underlying_id);
    }
  }

  const uRowsById = {};
  const uDatesById = {};
  let latestMarketDate = '';
  for (const [, uid] of underlyingsMap.entries()) {
    const rows = await OY_IDB.getDailyForStock(uid);
    if (!rows.length) continue;
    rows.sort((a, b) => (a.trade_date < b.trade_date ? -1 : a.trade_date > b.trade_date ? 1 : 0));
    uRowsById[uid] = rows;
    uDatesById[uid] = rows.map((r) => r.trade_date).filter(Boolean);
    const lastD = rows[rows.length - 1].trade_date;
    if (lastD && lastD > latestMarketDate) latestMarketDate = lastD;
  }

  const tradeDate = OY_IDB.cleanDate(cfg.tradeDate) || latestMarketDate || OY_IDB.todayIso();
  const uLookback = Math.max(0, Math.round(Number(cfg.uLookbackDays) || 0));
  const uCutoff = oyCutoffIso(tradeDate, uLookback);
  const uStatsAll = [];

  for (const [uname, uid] of underlyingsMap.entries()) {
    const allRows = uRowsById[uid];
    if (!allRows || !allRows.length) continue;
    const sub = allRows.filter((r) => r.trade_date && r.trade_date <= tradeDate && (!uCutoff || r.trade_date >= uCutoff));
    if (sub.length < (uLookback > 0 && uLookback < 10 ? 2 : 5)) continue;

    const firstUD = sub[0].trade_date;
    const uStartIso = (uCutoff && firstUD < uCutoff) ? uCutoff : firstUD;
    const uCalDays = oyDiffCalDays(uStartIso, tradeDate);
    const activeRows = sub.filter((r) => (Number(r.volume) || 0) > 0);
    const activeCount = activeRows.length;
    const denom = avgByTradedDays ? Math.max(1, activeCount) : uCalDays;

    const sumVol = activeRows.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const sumTrd = activeRows.reduce((s, r) => s + (Number(r.trade_count) || 0), 0);
    const sumVal = activeRows.reduce((s, r) => s + (Number(r.trade_value) || 0), 0);
    const meanVol = activeCount ? sumVol / denom : 0;
    const meanTrades = activeCount ? sumTrd / denom : 0;
    const meanValue = activeCount ? sumVal / denom : 0;
    const stability = sub.length ? activeCount / sub.length : 0;
    const cvArr = avgByTradedDays
      ? activeRows.map((r) => Number(r.volume) || 0)
      : activeRows.map((r) => Number(r.volume) || 0).concat(new Array(Math.max(0, uCalDays - activeCount)).fill(0));
    const cv = meanVol > 0 && cvArr.length ? oyPstdev(cvArr) / meanVol : 999;

    const closes = sub.map((r) => Number(r.close_price) || 0).filter((v) => v > 0);
    const rets = [];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
    const sigma = rets.length > 1 ? oyPstdev(rets) : 0;

    uStatsAll.push({
      underlying: uname,
      underlying_id: uid,
      mean_volume: meanVol,
      mean_trade_count: meanTrades,
      mean_trade_value: meanValue,
      sigma_daily: sigma,
      liquidity_stability: stability,
      volume_cv: cv,
      active_days: activeCount,
      total_days: sub.length,
      cal_days: uCalDays,
    });
  }

  if (!uStatsAll.length) {
    return { ok: false, error: 'NO_DAILY_DATA', message: 'سابقه روزانه‌ای برای سهم‌های پایه در بازهٔ انتخاب‌شده یافت نشد.' };
  }

  const sortedVols = uStatsAll.map((s) => s.mean_volume).sort((a, b) => a - b);
  const lowPct = Math.min(0.9, Math.max(0, Number(cfg.uLowPct) || 0));
  const pctThreshold = (sortedVols.length && lowPct > 0) ? (sortedVols[Math.min(sortedVols.length - 1, Math.floor(sortedVols.length * lowPct))] || 0) : 0;
  const volThreshold = Math.max(Number(cfg.uMinVolume) || 0, pctThreshold);

  const screenTs = Date.now();
  const uPassedSet = new Set();
  const uScreenRows = [];
  for (const s of uStatsAll) {
    const reasons = [];
    if (s.mean_volume < volThreshold) reasons.push('low_volume');
    if (Number(cfg.uMinTrades) > 0 && s.mean_trade_count < Number(cfg.uMinTrades)) reasons.push('low_trades');
    if (s.liquidity_stability < Number(cfg.uMinStability)) reasons.push('unstable');
    if (s.sigma_daily < Number(cfg.uMinSigma)) reasons.push('low_sigma');
    if (s.sigma_daily > Number(cfg.uMaxSigma)) reasons.push('high_sigma');
    const ok = reasons.length === 0;
    if (ok) uPassedSet.add(s.underlying);
    uScreenRows.push({
      underlying: s.underlying,
      underlying_id: s.underlying_id,
      trade_date: tradeDate,
      mean_volume: s.mean_volume,
      mean_trade_count: s.mean_trade_count,
      mean_trade_value: s.mean_trade_value,
      sigma_daily: s.sigma_daily,
      liquidity_stability: s.liquidity_stability,
      volume_cv: s.volume_cv,
      active_days: s.active_days,
      total_days: s.total_days,
      cal_days: s.cal_days,
      avg_mode: avgByTradedDays ? 'traded' : 'calendar',
      lookback_days: uLookback,
      passed: ok ? 1 : 0,
      reason: reasons.join(','),
      fetched_at: screenTs,
    });
  }
  await OY_IDB.putMany('underlying_screen', uScreenRows);

  // غربال قراردادهای آپشن بر اساس بازهٔ انتخاب‌شده و مبنای میانگین (روز معاملاتی / روز تقویمی)
  const optTypeMode = (cfg.optionTypes === 'C' || cfg.optionTypes === 'P') ? cfg.optionTypes : 'ALL';
  const refMs = Date.parse(tradeDate + 'T00:00:00Z');
  const cCutoff = oyCutoffIso(tradeDate, lookbackDays);
  const minHist = (lookbackDays > 0 && lookbackDays < 10) ? 2 : 5;
  const cScreenRows = [];
  let cPassedCount = 0;

  for (const c of contracts) {
    if (optTypeMode !== 'ALL' && c.option_type !== optTypeMode) continue;

    let dtm = 0;
    if (c.expiry && isFinite(refMs)) {
      const expMs = Date.parse(c.expiry + 'T00:00:00Z');
      if (isFinite(expMs)) dtm = Math.round((expMs - refMs) / 86400000);
    }

    if (cfg.respectUnderlyingScreen && !uPassedSet.has(c.underlying)) {
      cScreenRows.push({
        option_id: c.option_id,
        symbol: c.symbol,
        underlying: c.underlying,
        underlying_id: c.underlying_id,
        option_type: c.option_type,
        expiry: c.expiry,
        strike: c.strike,
        trade_date: tradeDate,
        mean_volume: 0,
        mean_trade_count: 0,
        mean_trade_value: 0,
        median_volume: 0,
        liquidity_stability: 0,
        liquidity_score: 0,
        volume_cv: 999,
        sigma_price: 0,
        days_to_maturity: Math.max(0, dtm),
        active_days: 0,
        total_days: 0,
        cal_days: 0,
        avg_mode: avgByTradedDays ? 'traded' : 'calendar',
        lookback_days: lookbackDays,
        last_price: Number(c.last_price) || Number(c.close_price) || 0,
        is_new: 0,
        passed: 0,
        reason: 'underlying_failed',
        stage: 'initial',
        fetched_at: screenTs,
      });
      continue;
    }

    const cRowsAll = (await OY_IDB.getDailyForStock(c.option_id))
      .filter((r) => r.trade_date && r.trade_date <= tradeDate)
      .sort((a, b) => (a.trade_date < b.trade_date ? -1 : a.trade_date > b.trade_date ? 1 : 0));

    const firstCDate = cRowsAll.length ? cRowsAll[0].trade_date : '';
    const uDatesAll = (uDatesById[c.underlying_id] || []).filter((d) => d <= tradeDate);
    let startIso = firstCDate || (uDatesAll.length ? uDatesAll[0] : tradeDate);
    if (cCutoff && startIso < cCutoff) startIso = cCutoff;

    const dateSet = new Set();
    for (const ud of uDatesAll) { if (ud >= startIso) dateSet.add(ud); }
    for (const cr of cRowsAll) { if (cr.trade_date >= startIso) dateSet.add(cr.trade_date); }
    let calDates = Array.from(dateSet).sort();

    if (lookbackDays === 0 && calDates.length > 120) {
      calDates = calDates.slice(-120);
      startIso = calDates[0];
    }

    const winRows = cRowsAll.filter((r) => r.trade_date >= startIso && r.trade_date <= tradeDate);
    const calDays = oyDiffCalDays(startIso, tradeDate);
    const marketOpenDays = calDates.length;
    const activeRows = winRows.filter((r) => (Number(r.volume) || 0) > 0);
    const activeDays = activeRows.length;

    let lastPrice = 0;
    for (let i = cRowsAll.length - 1; i >= 0; i--) {
      lastPrice = Number(cRowsAll[i].last_price) || Number(cRowsAll[i].close_price) || 0;
      if (lastPrice > 0) break;
    }
    if (!(lastPrice > 0)) {
      lastPrice = Number(c.last_price) || Number(c.close_price) || 0;
    }

    if (marketOpenDays < minHist && activeDays < 1) {
      cScreenRows.push({
        option_id: c.option_id,
        symbol: c.symbol,
        underlying: c.underlying,
        underlying_id: c.underlying_id,
        option_type: c.option_type,
        expiry: c.expiry,
        strike: c.strike,
        trade_date: tradeDate,
        mean_volume: 0,
        mean_trade_count: 0,
        mean_trade_value: 0,
        median_volume: 0,
        liquidity_stability: 0,
        liquidity_score: 0,
        volume_cv: 999,
        sigma_price: 0,
        days_to_maturity: Math.max(0, dtm),
        active_days: 0,
        total_days: marketOpenDays,
        cal_days: calDays,
        avg_mode: avgByTradedDays ? 'traded' : 'calendar',
        lookback_days: lookbackDays,
        last_price: lastPrice,
        is_new: 0,
        passed: 0,
        reason: 'short_history',
        stage: 'initial',
        fetched_at: screenTs,
      });
      continue;
    }

    const isNewContract = marketOpenDays < minHist && activeDays >= 1;
    const stability = marketOpenDays > 0 ? activeDays / marketOpenDays : 0;

    const sumVol = activeRows.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const sumTrd = activeRows.reduce((s, r) => s + (Number(r.trade_count) || 0), 0);
    const sumVal = activeRows.reduce((s, r) => s + (Number(r.trade_value) || 0), 0);

    const denom = avgByTradedDays ? Math.max(1, activeDays) : calDays;
    const meanVol = activeDays > 0 ? sumVol / denom : 0;
    const meanTrades = activeDays > 0 ? sumTrd / denom : 0;
    const meanValue = activeDays > 0 ? sumVal / denom : 0;
    const valMToman = meanValue / 1e7;

    const seriesVols = avgByTradedDays
      ? activeRows.map((r) => Number(r.volume) || 0)
      : activeRows.map((r) => Number(r.volume) || 0).concat(new Array(Math.max(0, calDays - activeDays)).fill(0));
    const medianVol = seriesVols.length ? oyMedian(seriesVols) : 0;
    const cv = (meanVol > 0 && seriesVols.length) ? oyPstdev(seriesVols) / meanVol : 999;
    const score = oyLiquidityScore(meanVol, meanTrades, meanValue, stability, medianVol);

    // نوسان قیمت قرارداد فقط از روزهای معامله‌دار حساب می‌شود تا روزهای بدون معامله عدد σ را به‌غلط کوچک نکنند
    let closes = activeRows.map((r) => Number(r.close_price) || 0).filter((v) => v > 0);
    if (closes.length < 2 && activeDays >= 1) {
      closes = cRowsAll
        .filter((r) => (Number(r.volume) || 0) > 0 && (Number(r.close_price) || 0) > 0)
        .map((r) => Number(r.close_price) || 0);
    }
    const rets = [];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
    const sigma = rets.length > 1 ? oyPstdev(rets) : 0;

    const reasons = [];
    if (dtm <= 0) reasons.push('expired');
    else if (Number(cfg.cMinDays) > 0 && dtm < Number(cfg.cMinDays)) reasons.push('near_expiry');
    if (meanVol < Number(cfg.cMinVolume)) reasons.push('low_volume');
    if (meanTrades < Number(cfg.cMinTrades)) reasons.push('low_trades');
    if (Number(cfg.cMinValue) > 0 && valMToman < Number(cfg.cMinValue)) reasons.push('low_value');
    if (!isNewContract) {
      if (stability < Number(cfg.cMinStability)) reasons.push('unstable');
      if (sigma < Number(cfg.cMinSigma)) reasons.push('low_sigma');
      if (score < Number(cfg.cMinScore)) reasons.push('low_score');
    }

    const ok = reasons.length === 0;
    const reasonStr = (ok && isNewContract) ? 'new_contract' : reasons.join(',');
    if (ok) cPassedCount++;
    cScreenRows.push({
      option_id: c.option_id,
      symbol: c.symbol,
      underlying: c.underlying,
      underlying_id: c.underlying_id,
      option_type: c.option_type,
      expiry: c.expiry,
      strike: c.strike,
      trade_date: tradeDate,
      mean_volume: meanVol,
      mean_trade_count: meanTrades,
      mean_trade_value: meanValue,
      median_volume: medianVol,
      liquidity_stability: stability,
      liquidity_score: score,
      volume_cv: cv,
      sigma_price: sigma,
      days_to_maturity: Math.max(0, dtm),
      active_days: activeDays,
      total_days: marketOpenDays,
      cal_days: calDays,
      avg_mode: avgByTradedDays ? 'traded' : 'calendar',
      lookback_days: lookbackDays,
      last_price: lastPrice,
      is_new: isNewContract ? 1 : 0,
      passed: ok ? 1 : 0,
      reason: reasonStr,
      stage: 'initial',
      fetched_at: screenTs,
    });
  }

  await OY_IDB.putMany('contract_screen', cScreenRows);
  await OY_IDB.setMeta('lastScreenAt', Date.now());
  await OY_IDB.setMeta('lastScreenTradeDate', tradeDate);
  const status = await OY_IDB.getStats();
  return {
    ok: true,
    tradeDate,
    lookbackDays,
    avgByTradedDays,
    underlyingsTotal: uScreenRows.length,
    underlyingsPassed: uPassedSet.size,
    contractsTotal: cScreenRows.length,
    contractsPassed: cPassedCount,
    underlyingRows: uScreenRows,
    contractRows: cScreenRows,
    status,
  };
}

async function dbGetScreenResults(p) {
  const [contracts, uAll, cAll, mAll, status] = await Promise.all([
    OY_IDB.getAll('contracts'),
    OY_IDB.getAll('underlying_screen'),
    OY_IDB.getAll('contract_screen'),
    OY_IDB.getAll('contract_metrics'),
    OY_IDB.getStats(),
  ]);
  let td = (p && p.tradeDate) ? OY_IDB.cleanDate(p.tradeDate) : '';
  if (!td) td = status.latestScreenDate || '';

  const cTypeById = {};
  for (const c of contracts) cTypeById[c.option_id] = c.option_type || 'C';

  const metricsByKey = {};
  for (const m of mAll) {
    if (!td || m.trade_date === td) metricsByKey[m.option_id] = m;
  }

  const underlyingRows = td ? uAll.filter((r) => r.trade_date === td) : uAll;
  const contractRows = (td ? cAll.filter((r) => r.trade_date === td) : cAll).map((r) => {
    const m = metricsByKey[r.option_id];
    return Object.assign({}, r, {
      option_type: r.option_type || cTypeById[r.option_id] || 'C',
      iv: m ? m.iv : undefined,
      delta: m ? m.delta : undefined,
      theta: m ? m.theta : undefined,
      vega: m ? m.vega : undefined,
      gamma: m ? m.gamma : undefined,
    });
  });

  const datesSet = new Set();
  for (const r of cAll) if (r.trade_date) datesSet.add(r.trade_date);
  for (const r of uAll) if (r.trade_date) datesSet.add(r.trade_date);

  return {
    ok: true,
    tradeDate: td,
    availableDates: Array.from(datesSet).sort().reverse(),
    underlyingRows,
    contractRows,
    status,
  };
}

/* ---------- آزمایشگاه اسکن چندروزه (Scanner Lab) ---------- */
async function labGetAll() {
  const data = await OY_IDB.getAllLab();
  return Object.assign({ ok: true }, data);
}

async function labUpsertBatch(p) {
  const res = await OY_IDB.putLabBatch(p || {});
  return Object.assign({ ok: true }, res);
}

async function labDeleteOpps(p) {
  const oppIds = Array.isArray(p && p.oppIds) ? p.oppIds : [];
  const res = await OY_IDB.deleteLabOpps(oppIds);
  return Object.assign({ ok: true }, res);
}

async function labClearAll() {
  const stats = await OY_IDB.clearLab();
  return { ok: true, stats };
}

async function labOpenSyncPage() {
  const url = chrome.runtime.getURL('db-sync.html?mode=research');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    try { if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true }); } catch (e) {}
    return { ok: true, created: false, tabId: tabs[0].id };
  }
  const nt = await chrome.tabs.create({ url, active: true });
  return { ok: true, created: true, tabId: nt.id };
}

