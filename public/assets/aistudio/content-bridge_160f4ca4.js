// content-bridge.js — در صفحه‌ی برنامه (فایل محلی یا localhost) اجرا می‌شود
// فقط وقتی صفحه نشانگر data-app="strategy-pnl" داشته باشد فعال است.
(function () {
  'use strict';
  if (window.__tsetabBridge) return;
  if (document.documentElement.getAttribute('data-app') !== 'strategy-pnl') return;
  window.__tsetabBridge = true;

  const ALLOWED = ['PING', 'CHECK_TSETAB', 'OPEN_TSETAB', 'NAVIGATE_TO_STRATEGY', 'FILL_STRATEGY', 'READ_POSITIONS', 'OFFSET_POSITIONS', 'FETCH_QUEUE', 'QUEUE_DIAG', 'FETCH_VOLATILITY_DATA', 'OPEN_TSETMC', 'BALE_SEND', 'SHOW_TARGET_NOTIFICATION', 'DB_STATUS', 'FETCH_CHAIN_AND_DAILY', 'DB_CANCEL', 'RUN_INITIAL_SCREEN', 'GET_SCREEN_RESULTS', 'OPEN_DB_SYNC', 'ARCHIVE_EXPIRED', 'GET_EXPIRED_ARCHIVE', 'SYNC_MARKET_ARCHIVE', 'LAB_GET_ALL', 'LAB_UPSERT_BATCH', 'LAB_DELETE_OPPS', 'LAB_CLEAR', 'OPEN_RESEARCH_DB_SYNC'];
  const emit = (name, obj) => window.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(obj) }));
  const ready = () => emit('tsetab-bridge-ready', { ready: true, timestamp: Date.now(), version: chrome.runtime.getManifest().version });

  // دست‌دادن: برنامه می‌تواند هر زمان «hello» بفرستد
  window.addEventListener('tsetab-hello', ready);

  window.addEventListener('tsetab-send', async (ev) => {
    let req = null;
    try {
      req = JSON.parse(ev.detail);
      if (!req || typeof req.requestId !== 'string' || ALLOWED.indexOf(req.type) < 0) throw new Error('INVALID_REQUEST');
      const res = await chrome.runtime.sendMessage({ type: req.type, payload: req.payload || {} });
      emit('tsetab-result', Object.assign({}, res || { ok: false, error: 'NO_RESPONSE' }, { requestId: req.requestId }));
    } catch (err) {
      const em = String((err && err.message) || err); const stale = /context invalidated|Receiving end does not exist/i.test(em);
      emit('tsetab-result', { ok: false, error: stale ? 'EXTENSION_UPDATED' : 'BRIDGE_ERROR', message: stale ? 'افزونه به‌روزرسانی یا بارگذاری مجدد شده است؛ صفحه‌ی برنامه را یک بار رفرش کنید (F5).' : em, requestId: (req && req.requestId) || null });
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'TSETAB_EVENT') {
      emit('tsetab-event', msg.event);
      try { sendResponse({ ok: true }); } catch (e) {}
    }
  });

  ready();
})();
