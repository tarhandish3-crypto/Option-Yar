// broker.js — در صفحه‌ی کارگزاری (khobregan.tsetab.ir) اجرا می‌شود.
// فقط فرم «برآورد استراتژی» را پر می‌کند. هیچ‌وقت دکمه‌ی ذخیره یا ثبت سفارش را نمی‌زند.
(function () {
  'use strict';
  if (window.__tsetabBroker) return;
  window.__tsetabBroker = true;

  // ---- انتخابگرها (در یک‌جا تا با تغییر سایت راحت اصلاح شوند)
  const SEL = {
    newBtn: 'button.e-btnNew',
    rowBody: '.o-item-body',
    rowMark: '.instrument-title, .ng-select',
    addRow: ['section.o-footer button', 'div.o-item-row > div:nth-child(1) > button'],
    search: 'client-instrument-search',
    selectContainer: '.ng-select-container',
    option: 'div.ng-option',
    title: '.instrument-title span',
    qty: 'c-k-input-number[formcontrolname="quantity"] input',
    side: 'client-option-strategy-estimation-main-ui-order-side',
    lock: 'client-option-strategy-estimation-main-ui-lock[formcontrolname="priceLock"]',
    headerTitle: 'client-option-strategy-estimation-header input[formcontrolname="title"]',
    posTab: 'button.c-tab',
    grid: '.ag-body-viewport',
    gridCenter: '.ag-center-cols-container .ag-row',
    gridPinned: '.ag-pinned-right-cols-container .ag-row'
  };
  const STRATEGY_HASH = '#/stock/derivative/main/strategy-estimation';
  const PRICE_SOURCE = 'سرخط';

  let trace = [], t0 = Date.now();
  const T = (s) => { trace.push(((Date.now() - t0) / 1000).toFixed(1) + 's ' + s); if (trace.length > 80) trace.shift(); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s == null ? '' : s).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[‌‎‏\s]+/g, '')
    .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632);
  const isLogin = () => location.hash.includes('/login');
  const isStrategy = () => location.hash.includes('/strategy-estimation');
  const state = () => ({ isLogin: isLogin(), isStrategy: isStrategy(), url: location.href, ver: (() => { try { return chrome.runtime.getManifest().version; } catch (e) { return ''; } })() });
  const fail = (error, message, extra) => Object.assign({ ok: false, error, message }, extra || {});

  function waitUntil(fn, timeout, step) {
    timeout = timeout || 10000; step = step || 40;
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      (function tick() {
        let v = null;
        try { v = fn(); } catch (e) { v = null; }
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return reject(new Error('TIMEOUT'));
        setTimeout(tick, step);
      })();
    });
  }

  const nativeSet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function setVal(input, v) {
    input.focus();
    nativeSet.call(input, String(v));
    ['input', 'change', 'blur'].forEach((n) => input.dispatchEvent(new Event(n, { bubbles: true })));
  }
  function press(el) {
    ['mousedown', 'mouseup', 'click'].forEach((n) => el.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true, view: window })));
  }

  const rows = () => Array.from(document.querySelectorAll(SEL.rowBody)).filter((b) => b.querySelector(SEL.rowMark));
  /* کادر «جستجو نماد»: ng-select ای که placeholder آن «جستجو نماد» است (نام تگ والد در سایت ثابت فرض نمی‌شود) */
  const PH = 'جستجو نماد';
  const emptySearch = () => {
    const ph = Array.from(document.querySelectorAll('.ng-placeholder')).find((e) => norm(e.textContent).includes(norm(PH)) && e.offsetParent !== null);
    return ph ? (ph.closest('.ng-select') || ph.closest('.ng-select-container') || ph.parentElement) : null;
  };
  const domInfo = () => ({ placeholders: Array.from(document.querySelectorAll('.ng-placeholder')).map((e) => e.textContent.trim().slice(0, 20)), ngSelects: document.querySelectorAll('.ng-select').length, itemBodies: document.querySelectorAll('.o-item-body').length, titles: document.querySelectorAll('.instrument-title').length });
  const filledTitles = () => Array.from(document.querySelectorAll(SEL.title)).filter((t) => t.textContent.trim());
  const overlayText = () => {
    const o = Array.from(document.querySelectorAll('.cdk-overlay-container, .modal, [role="dialog"], dialog, .swal2-container, .c-modal'))
      .map((e) => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
    return o.slice(0, 300);
  };

  // ---- وضعیت صفحه برای برنامه
  let lastHash = location.hash;
  let pendingOpenHudOnLogin = null;
  function report() {
    try { chrome.runtime.sendMessage({ type: 'BROKER_STATE', state: state() }).catch(() => {}); } catch (e) {}
    if (pendingOpenHudOnLogin && !isLogin()) {
      const pend = pendingOpenHudOnLogin;
      pendingOpenHudOnLogin = null;
      setTimeout(() => { try { openHudFromAction(pend); } catch (e) {} }, 450);
    }
  }
  window.addEventListener('hashchange', () => { if (location.hash !== lastHash) { lastHash = location.hash; report(); } });
  setTimeout(report, 300);

  // ---- ناوبری
  async function toStrategy() {
    if (isLogin()) return fail('LOGIN_REQUIRED', 'ابتدا در کارگزاری وارد شوید');
    if (!isStrategy()) location.hash = STRATEGY_HASH;
    try { await waitUntil(() => isStrategy() && document.querySelector(SEL.newBtn), 20000, 80); }
    catch (e) { return fail('PAGE_NOT_READY', 'صفحه‌ی برآورد استراتژی بارگذاری نشد'); }
    return { ok: true };
  }
  async function navigate() { const r = await toStrategy(); return r.ok ? { ok: true, message: 'صفحه‌ی برآورد آماده است' } : r; }

  // ---- پر کردن ساق‌ها
  async function selectSymbol(sym) {
    const target = norm(sym);
    T('انتخاب نماد ' + sym + ': منتظر سطر خالی');
    const search = await waitUntil(emptySearch, 8000);
    const cont = search.querySelector(SEL.selectContainer);
    if (!cont) throw new Error('SEARCH_CONTAINER_MISSING');
    press(cont);
    const inp = await waitUntil(() => search.querySelector('input[type="text"]'), 4000);
    T('نماد تایپ شد'); setVal(inp, sym);
    const opt = await waitUntil(() => {
      const os = Array.from(document.querySelectorAll(SEL.option)).filter((o) => !o.classList.contains('ng-option-disabled'));
      if (!os.length) return null;
      const first = (o) => norm(String(o.textContent || '').trim().split(/[\s\-–—|/(]+/)[0]);
      return os.find((o) => first(o) === target) || os.find((o) => norm(o.textContent) === target) || os.find((o) => norm(o.textContent).startsWith(target)) || os.find((o) => norm(o.textContent).includes(target)) || null;
    }, 7000);
    T('گزینه پیدا شد: ' + norm(opt.textContent).slice(0, 30));
    const before = filledTitles().length; opt.click();
    await waitUntil(() => filledTitles().length > before, 7000);
    T('عنوان ساق: ' + filledTitles().map((t) => t.textContent.trim().slice(0, 20)).join('، '));
  }

  async function ensurePriceSource(row, warnings, sym) {
    try {
      const lock = await waitUntil(() => row.querySelector(SEL.lock), 3000);
      if (!lock.querySelector(SEL.selectContainer)) return; /* در این نسخه‌ی کارگزاری قفل قیمت یک دکمه است، نه لیست */
      const label = () => { const e = lock.querySelector('.ng-value-label'); return e ? norm(e.textContent) : ''; };
      await waitUntil(label, 2500).catch(() => {});
      if (label() === norm(PRICE_SOURCE)) return;
      const cont = lock.querySelector(SEL.selectContainer);
      if (!cont) { warnings.push('منبع قیمت ' + sym + ' تشخیص داده نشد؛ دستی بررسی کنید'); return; }
      press(cont);
      const opt = await waitUntil(() => Array.from(document.querySelectorAll(SEL.option)).find((o) => norm(o.textContent) === norm(PRICE_SOURCE)), 3000);
      opt.click();
      await sleep(150);
      if (label() !== norm(PRICE_SOURCE)) warnings.push('منبع قیمت ' + sym + ' روی «' + PRICE_SOURCE + '» قرار نگرفت؛ دستی بررسی کنید');
    } catch (e) { warnings.push('منبع قیمت ' + sym + ' بررسی نشد؛ دستی بررسی کنید'); }
  }

  /* دکمه‌ی «صف» کنار قیمت (button.e-toggle): اگر خاموش است (کلاس quaternary-icon-color) یک بار فشرده می‌شود تا قیمت روی صف قرار گیرد */
  async function ensureQueueToggle(row, warnings, sym) {
    try {
      const b = row.querySelector(SEL.lock + ' button.e-toggle') || row.querySelector('.o-price-group button.e-toggle') || row.querySelector('button.e-toggle');
      if (!b) { warnings.push('دکمه‌ی صف ' + sym + ' پیدا نشد؛ دستی بررسی کنید'); return; }
      const state = () => b.className + '|' + (b.getAttribute('aria-pressed') || '');
      const off = () => /quaternary-icon-color/.test(b.className);
      if (!off()) { T('دکمه‌ی صف ' + sym + ' از قبل فعال است'); return; }
      const before = state();
      b.scrollIntoView({ block: 'center' });
      b.click(); await sleep(400);
      T('دکمه‌ی صف ' + sym + ' کلیک شد؛ کلاس: ' + b.className.replace(/-is-/g, '').slice(0, 90));
      if (state() === before) {
        const o = { bubbles: true, cancelable: true, view: window, pointerId: 1, pointerType: 'mouse' };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach((n) => b.dispatchEvent(new (n.startsWith('pointer') ? PointerEvent : MouseEvent)(n, o)));
        b.click(); await sleep(400);
        T('تلاش دوم برای دکمه‌ی صف ' + sym);
      }
      if (state() === before) warnings.push('وضعیت دکمه‌ی صف ' + sym + ' تغییر نکرد؛ دستی بررسی کنید');
    } catch (e) { warnings.push('دکمه‌ی صف ' + sym + ' بررسی نشد؛ دستی بررسی کنید'); }
  }

  async function fillLeg(leg, i, warnings) {
    if (!emptySearch()) { /* فرم جدید ممکن است هیچ سطری نداشته باشد؛ با دکمه‌ی + سطر خالی اضافه می‌شود */
      let btn = null;
      for (const s of SEL.addRow) { btn = document.querySelector(s); if (btn) break; }
      if (!btn) throw Object.assign(new Error('دکمه‌ی افزودن سطر پیدا نشد'), { code: 'ADD_ROW_FAILED' });
      press(btn); T('دکمه‌ی افزودن سطر زده شد');
      await waitUntil(emptySearch, 6000).catch(() => { throw Object.assign(new Error('سطر جدید باز نشد'), { code: 'ADD_ROW_FAILED', detail: domInfo() }); });
    }
    try { await selectSymbol(leg.symbol); }
    catch (e) { throw Object.assign(new Error('نماد «' + leg.symbol + '» در کارگزاری پیدا یا انتخاب نشد (' + (e && e.message) + ')'), { code: 'SYMBOL_FAILED', detail: domInfo() }); }
    T('نماد انتخاب شد: ' + leg.symbol);
    const row = rows()[i];
    if (!row) throw Object.assign(new Error('سطر ساق ' + (i + 1) + ' پیدا نشد'), { code: 'ROW_MISSING' });
    const qi = await waitUntil(() => { const e = row.querySelector(SEL.qty); return e && !e.disabled ? e : null; }, 5000)
      .catch(() => { throw Object.assign(new Error('فیلد تعداد ساق ' + (i + 1) + ' پیدا نشد'), { code: 'QTY_FAILED' }); });
    T('تعداد: ' + leg.quantity); setVal(qi, leg.quantity);
    const side = row.querySelector(SEL.side + ' div.' + (leg.side === 'long' ? 'buy' : 'sell'));
    if (!side) throw Object.assign(new Error('دکمه‌ی خرید/فروش ساق ' + (i + 1) + ' پیدا نشد'), { code: 'SIDE_FAILED' });
    if (!side.classList.contains('-isActive')) press(side);
    await ensurePriceSource(row, warnings, leg.symbol);
    await ensureQueueToggle(row, warnings, leg.symbol);
    T('ساق ' + (i + 1) + ' کامل شد');
  }

  let busy = false;
  async function fill(p) {
    if (busy) return fail('BUSY', 'عملیات قبلی هنوز در حال انجام است');
    busy = true; trace = []; t0 = Date.now(); T('شروع پر کردن');
    const warnings = [];
    let done = 0;
    try {
      const nav = await toStrategy(); T('صفحه برآورد: ' + (nav.ok ? 'آماده' : nav.error));
      if (!nav.ok) return nav;
      T('قبل از «برآورد جدید»: ردیف ' + rows().length + '، عنوان پر ' + filledTitles().length + '، کادر نماد ' + document.querySelectorAll(SEL.search).length);
      press(document.querySelector(SEL.newBtn)); T('برآورد جدید زده شد'); await sleep(400);
      try { await waitUntil(() => !filledTitles().length, 8000); T('فرم خالی شد'); }
      catch (e) {
        const d = { searchBoxes: document.querySelectorAll(SEL.search).length, rows: rows().length, filledTitles: filledTitles().map((t) => t.textContent.trim().slice(0, 25)), dialog: overlayText(), hash: location.hash };
        T('فرم جدید آماده نشد: ' + JSON.stringify(d));
        return fail('NEW_FORM_NOT_READY', 'فرم برآورد جدید آماده نشد (شاید پنجره‌ی تأیید باز شده یا ساق‌های قبلی پاک نشده‌اند)', { detail: d });
      }
      for (let i = 0; i < p.legs.length; i++) {
        try { await fillLeg(p.legs[i], i, warnings); done++; }
        catch (e) { return fail(e.code || 'LEG_FAILED', e.message, { filled: done, failedLeg: i + 1, symbol: p.legs[i].symbol, warnings, detail: e.detail || null }); }
      }
      const ti = document.querySelector(SEL.headerTitle);
      if (ti) setVal(ti, p.title); else warnings.push('فیلد عنوان پیدا نشد؛ عنوان را دستی وارد کنید');
      if (p.chartMeta && done > 0 && !p._fromHud) {
        try { setTimeout(() => { try { hudOpen(p.chartMeta); } catch (e) {} }, 60); } catch (e) {}
      }
      let ordersOpened = 0, ordersTotal = 0, ordersMissing = [];
      if (p.openOrders && done > 0 && !p._fromHud) {
        const metaLegs = (p.chartMeta && Array.isArray(p.chartMeta.legs)) ? p.chartMeta.legs : [];
        const orderReqs = p.legs.slice(0, done).map((leg, idx) => {
          const ml = metaLegs[idx] || {};
          return {
            symbol: leg.symbol,
            assetType: ml.type === 'S' ? 'S' : 'O',
            orderSide: leg.side === 'long' ? 'buy' : 'sell',
            quantity: Math.max(1, Math.round(Number(leg.quantity) || 1)),
            price: Number(ml.prem) > 0 ? Math.round(Number(ml.prem)) : 0,
            priceLocked: false,
            preferExactTrigger: true
          };
        });
        ordersTotal = orderReqs.length;
        const ordRes = await openFloatingOrdersCore(orderReqs, { sharedWarnings: warnings, preferFormFirst: true, formOnly: true });
        ordersOpened = (ordRes && ordRes.opened) ? ordRes.opened : 0;
        ordersMissing = (ordRes && Array.isArray(ordRes.missing)) ? ordRes.missing : [];
        if (ordersMissing.length) {
          warnings.push('پنجره سفارش برای «' + ordersMissing.join('، ') + '» به‌صورت خودکار باز نشد (دکمه پنجره سفارش کنار نماد پیدا نشد).');
        }
      }
      return { ok: true, filled: done, warnings, ordersOpened, ordersTotal, ordersMissing };
    } finally { busy = false; }
  }

  // ---- خواندن موقعیت‌های باز
  const toNum = (t) => {
    const s = norm(t).replace(/[,٬()]/g, '');
    if (!s || /^[-–—]+$/.test(s)) return 0;
    const v = parseFloat(s); return isFinite(v) ? v : 0;
  };
  const toSigned = (t) => { const raw = norm(t).replace(/[−–—]/g, '-'); const v = toNum(raw); return /^\(.*\)$/.test(raw.trim()) || /^-\d/.test(raw.trim()) ? -Math.abs(v) : v; };
  const headerMap = (root) => {
    const h = {}, scope = root || document;
    scope.querySelectorAll('.ag-header-cell[col-id]').forEach((e) => {
      h[e.getAttribute('col-id')] = norm(((e.querySelector('.ag-header-cell-text') || e).textContent) || '');
    });
    return h;
  };
  const isAgElemVisible = (el) => !!(el && el.offsetParent !== null && !el.classList.contains('ag-hidden'));
  const findPosGrid = (pred) => {
    const roots = Array.from(document.querySelectorAll('.ag-root-wrapper')).filter((r) => r.offsetParent !== null);
    for (const r of roots) {
      const vp = Array.from(r.querySelectorAll(SEL.grid)).find((g) => g.offsetParent !== null) || r.querySelector(SEL.grid);
      if (!vp) continue;
      const hm = headerMap(r);
      if (!pred || pred(hm, r, vp)) return { root: r, grid: vp, headers: hm };
    }
    const vp = Array.from(document.querySelectorAll(SEL.grid)).find((g) => g.offsetParent !== null) || document.querySelector(SEL.grid);
    if (!vp) return null;
    const r = (vp.closest && vp.closest('.ag-root-wrapper')) || document;
    const hm = headerMap(r);
    return (!pred || pred(hm, r, vp)) ? { root: r, grid: vp, headers: hm } : null;
  };
  async function waitGridSettled(root, timeout) {
    const sc = root || document;
    const deadline = Date.now() + (timeout || 7500);
    let lastCount = -1, stableSince = 0;
    while (Date.now() < deadline) {
      const loading = Array.from(sc.querySelectorAll('.ag-overlay-loading-wrapper')).some(isAgElemVisible);
      const noRows = Array.from(sc.querySelectorAll('.ag-overlay-no-rows-wrapper')).some(isAgElemVisible);
      const rowsNow = sc.querySelectorAll('.ag-center-cols-container .ag-row, .ag-pinned-right-cols-container .ag-row');
      const cnt = rowsNow.length;
      let hasText = false;
      for (let i = 0; i < Math.min(cnt, 6); i++) {
        if ((rowsNow[i].textContent || '').trim()) { hasText = true; break; }
      }
      if (!loading && ((noRows && cnt === 0) || (cnt > 0 && hasText))) {
        if (cnt === lastCount) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 420) return;
        } else {
          lastCount = cnt;
          stableSince = Date.now();
        }
      } else {
        lastCount = -1;
        stableSince = 0;
      }
      await sleep(120);
    }
  }
  function extractRowSymbol(rowEl) {
    if (!rowEl) return '';
    const exact = rowEl.querySelector('[col-id="instrumentName"] section span[contenttype]')
      || rowEl.querySelector('[col-id="instrumentName"] .ag-cell-value')
      || rowEl.querySelector('[col-id="instrument"] .ag-cell-value')
      || rowEl.querySelector('[col-id="lVal18AFC"] .ag-cell-value')
      || rowEl.querySelector('[col-id="symbol"] .ag-cell-value')
      || rowEl.querySelector('[col-id="namad"] .ag-cell-value');
    if (exact) {
      const t = String(exact.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) return t;
    }
    const vals = rowEl.querySelectorAll('.ag-cell-value, .ag-cell');
    for (let i = 0; i < vals.length; i++) {
      const t = String(vals[i].textContent || '').replace(/\s+/g, ' ').trim();
      if (t && !/^[-–—]+$/.test(t) && !/^\d[\d,٬.]*$/.test(t)) return t;
    }
    return String(rowEl.textContent || '').replace(/\s+/g, ' ').trim();
  }
  /* خواندن کامل جدول ag-grid فعلی: اسکوپ به همان جدول، صبر برای لود/مجازی‌سازی سطرها، پوشش اسکرول افقی و ادغام ستون‌های چسبیده و وسط */
  async function scrapeGrid(grid, onRow) {
    const root = (grid && grid.closest && grid.closest('.ag-root-wrapper')) || document;
    const allHeaders = Object.assign({}, headerMap(root));
    const store = new Map();
    const order = [];
    let skippedEmpty = 0;

    const indexRows = (sel) => {
      const m = new Map();
      Array.from(root.querySelectorAll(sel)).forEach((r, k) => {
        const rid = r.getAttribute('row-id');
        const rix = r.getAttribute('row-index');
        const key = rix != null ? 'ix:' + rix : (rid != null ? 'id:' + rid : 'o:' + k);
        m.set(key, { el: r, rid, rix });
      });
      return m;
    };

    const waitRenderFrame = () => new Promise((res) => {
      try { requestAnimationFrame(() => requestAnimationFrame(res)); } catch (e) { setTimeout(res, 34); }
    });

    const readPass = () => {
      Object.assign(allHeaders, headerMap(root));
      const prMap = indexRows('.ag-pinned-right-cols-container .ag-row');
      const crMap = indexRows('.ag-center-cols-container .ag-row');
      const lrMap = indexRows('.ag-pinned-left-cols-container .ag-row');
      const keys = new Set([...prMap.keys(), ...crMap.keys()]);
      keys.forEach((key) => {
        const prInfo = prMap.get(key) || null;
        const crInfo = crMap.get(key) || null;
        const lrInfo = lrMap.get(key) || null;
        const pr = prInfo ? prInfo.el : null;
        const cr = crInfo ? crInfo.el : null;
        const lr = lrInfo ? lrInfo.el : null;
        let symbol = extractRowSymbol(pr);
        if (!symbol && cr) {
          const symCell = cr.querySelector('[col-id="instrumentName"], [col-id="instrument"], [col-id="lVal18AFC"], [col-id="symbol"], [col-id="namad"]');
          if (symCell) {
            symbol = String(((symCell.querySelector('.ag-cell-value') || symCell).textContent) || '').replace(/\s+/g, ' ').trim();
          }
          if (!symbol) symbol = extractRowSymbol(cr);
        }
        if (!symbol) { skippedEmpty++; return; }

        const cells = {}, texts = [];
        [pr, cr, lr].forEach((part) => {
          if (!part) return;
          part.querySelectorAll('.ag-cell').forEach((c) => {
            const t = String(c.textContent || '').replace(/\s+/g, ' ').trim();
            texts.push(t);
            const id = c.getAttribute('col-id');
            if (id && (t !== '' || cells[id] === undefined)) cells[id] = t;
          });
        });
        if (!Object.keys(cells).length && !texts.some(Boolean)) return;

        const rid = (prInfo && prInfo.rid != null) ? prInfo.rid : (crInfo && crInfo.rid != null ? crInfo.rid : null);
        const rix = (prInfo && prInfo.rix != null) ? prInfo.rix : (crInfo && crInfo.rix != null ? crInfo.rix : null);
        const rowKey = (rid != null ? 'rid:' + rid : (rix != null ? 'rix:' + rix : '')) + '|' + norm(symbol);
        let rec = store.get(rowKey);
        if (!rec) {
          rec = { symbol, cells: {}, texts: [] };
          store.set(rowKey, rec);
          order.push(rowKey);
        }
        Object.keys(cells).forEach((cid) => {
          if (cells[cid] !== '' || rec.cells[cid] === undefined) rec.cells[cid] = cells[cid];
        });
        if (texts.length >= rec.texts.length) rec.texts = texts;
      });
    };

    const hScroll = root.querySelector('.ag-body-horizontal-scroll-viewport');
    const scanAtCurrentY = async () => {
      await waitRenderFrame();
      readPass();
      if (hScroll && hScroll.scrollWidth > hScroll.clientWidth + 8) {
        const origL = hScroll.scrollLeft;
        const maxSpan = hScroll.scrollWidth - hScroll.clientWidth;
        const hStep = Math.max(140, Math.floor(hScroll.clientWidth * 0.7));
        hScroll.scrollLeft = 0;
        await sleep(50);
        hScroll.scrollLeft = -hStep;
        await sleep(40);
        const dir = hScroll.scrollLeft < -1 ? -1 : 1;
        hScroll.scrollLeft = 0;
        hScroll.dispatchEvent(new Event('scroll'));
        await sleep(100);
        readPass();
        for (let off = hStep; off <= maxSpan + hStep; off += hStep) {
          const targetL = dir * Math.min(maxSpan, off);
          const prevL = hScroll.scrollLeft;
          hScroll.scrollLeft = targetL;
          hScroll.dispatchEvent(new Event('scroll'));
          await sleep(150);
          await waitRenderFrame();
          readPass();
          if (Math.abs(hScroll.scrollLeft - prevL) < 2 && off >= maxSpan) break;
        }
        hScroll.scrollLeft = origL;
        hScroll.dispatchEvent(new Event('scroll'));
        await sleep(80);
      }
    };

    try { grid.scrollTop = 0; grid.dispatchEvent(new Event('scroll')); } catch (e) {}
    await sleep(300);
    await scanAtCurrentY();

    const step = Math.max(90, Math.floor((grid.clientHeight || 260) * 0.45));
    let stagnant = 0;
    for (let k = 0; k < 260; k++) {
      const maxTop = Math.max(0, grid.scrollHeight - grid.clientHeight);
      if (grid.scrollTop >= maxTop - 2) break;
      const beforeTop = grid.scrollTop;
      grid.scrollTop = Math.min(maxTop, beforeTop + step);
      grid.dispatchEvent(new Event('scroll'));
      await sleep(270);
      await scanAtCurrentY();
      if (Math.abs(grid.scrollTop - beforeTop) < 1) {
        if (++stagnant >= 2) break;
      } else {
        stagnant = 0;
      }
    }
    if (grid.scrollHeight > grid.clientHeight + 2) {
      grid.scrollTop = grid.scrollHeight;
      grid.dispatchEvent(new Event('scroll'));
      await sleep(280);
      await scanAtCurrentY();
    }
    try { grid.scrollTop = 0; grid.dispatchEvent(new Event('scroll')); } catch (e) {}

    order.forEach((rk) => {
      const rec = store.get(rk);
      if (rec) onRow(rec.symbol, rec.cells, rec.texts);
    });
    return { headers: allHeaders, rawCount: order.length, skippedEmpty };
  }
  async function readPositions() {
    if (busy) return fail('BUSY', 'عملیات قبلی هنوز در حال انجام است');
    if (isLogin()) return fail('LOGIN_REQUIRED', 'ابتدا در کارگزاری وارد شوید');
    busy = true;
    let prevHash = location.hash;
    try {
      /* اگر در صفحه‌ی برآورد نیستیم، خودمان به آنجا می‌رویم (و دیگر به صفحه‌ی قبلی برنمی‌گردیم) */
      const nav = await toStrategy(); if (!nav.ok) return nav;
      prevHash = location.hash;
      const tabBtns = () => Array.from(document.querySelectorAll(SEL.posTab));
      const findOpt = () => tabBtns().find((b) => norm(b.textContent).includes(norm('موقعیت های اختیار')));
      const tabBtn = await waitUntil(findOpt, 12000, 150).catch(() => null);
      if (!tabBtn) return fail('TAB_NOT_FOUND', 'تب «موقعیت‌های اختیار» پیدا نشد؛ ابتدا به صفحه‌ی برآورد بروید');
      press(tabBtn);
      await sleep(250);
      const g1Obj = await waitUntil(() => findPosGrid((hm) => hm.strikePrice !== undefined || hm.optionSide !== undefined), 10000, 120).catch(() => null);
      if (!g1Obj || !g1Obj.grid) return fail('GRID_NOT_OPTIONS', 'جدول «موقعیت‌های اختیار» نمایش داده نشد؛ دوباره امتحان کنید');
      await waitGridSettled(g1Obj.root, 7000);
      const out = [];
      /* col-id‌های ثابت جدول موقعیت‌های اختیار: optionSide, strikePrice, cSize, buyCount, sellCount */
      const resO = await scrapeGrid(g1Obj.grid, (symbol, c) => {
        const side = c.optionSide || '';
        out.push({ symbol, kind: /خرید/.test(side) ? 'کال' : /فروش/.test(side) ? 'پوت' : side, buy: toNum(c.buyCount), sell: toNum(c.sellCount), strike: toNum(c.strikePrice), size: toNum(c.cSize), value: toSigned(c.todayValue) });
      });
      const optHeaders = resO && resO.headers ? resO.headers : headerMap(g1Obj.root);
      /* موقعیت‌های سهم: تب «پورتفوی» */
      let stocks = [], stockInfo = null;
      try {
        const pb = tabBtns().find((b) => /پورتفوی|پرتفوی|پورتفولیو|پرتفولیو/.test(norm(b.textContent)));
        if (!pb) stockInfo = { error: 'تب «پورتفوی» پیدا نشد' };
        else {
          press(pb);
          await sleep(350);
          const isPortfolioHeaders = (hm) => !hm.optionSide && !hm.strikePrice && (
            hm.instrumentName !== undefined || hm.instrument !== undefined || hm.lVal18AFC !== undefined
            || hm.symbol !== undefined || hm.quantity !== undefined || Object.keys(hm).length >= 3
          );
          const g2Obj = await waitUntil(() => findPosGrid(isPortfolioHeaders), 10000, 120).catch(() => null);
          if (!g2Obj || !g2Obj.grid) {
            stockInfo = { error: 'جدول پورتفوی جایگزین جدول اختیار نشد یا بارگذاری نشد' };
          } else {
            await waitGridSettled(g2Obj.root, 8000);
            const hdPre = headerMap(g2Obj.root);
            if (hdPre.optionSide || hdPre.strikePrice) {
              stockInfo = { error: 'جدول پورتفوی جایگزین جدول اختیار نشد' };
            } else {
              const scrapedStocks = [], samples = [];
              const resS = await scrapeGrid(g2Obj.grid, (symbol, c, texts) => {
                scrapedStocks.push({ symbol, c, texts });
              });
              const hd = (resS && resS.headers) ? resS.headers : hdPre;
              const ids = Object.keys(hd);
              const qtyId = hd.quantity !== undefined ? 'quantity'
                : (hd.remainQuantity !== undefined ? 'remainQuantity'
                  : (hd.asset !== undefined ? 'asset'
                    : (hd.balance !== undefined ? 'balance'
                      : ids.find((k) => /تعداد|مانده|دارایی|حجم/.test(hd[k]) && !/قیمت|ارزش|درصد|سود|زیان|بلوکه|سفارش|میانگین|سر به سر|سربه‌سر/.test(hd[k])))));
              const valId = hd.todayValue !== undefined ? 'todayValue'
                : (hd.dayValue !== undefined ? 'dayValue'
                  : (hd.value !== undefined ? 'value'
                    : ids.find((k) => /ارزش روز|ارزش فعلی|ارزش خالص|ارزش/.test(hd[k]) && !/خرید|فروش|تمام شده|سود|زیان/.test(hd[k]))));
              scrapedStocks.forEach(({ symbol, c, texts }) => {
                if (samples.length < 3) samples.push({ symbol, cells: c, texts: texts.slice(0, 14) });
                const q = qtyId ? toNum(c[qtyId]) : 0;
                if (q > 0) stocks.push({ symbol, kind: 'سهم', buy: q, sell: 0, strike: 0, size: 0, value: toSigned(valId ? c[valId] : c.todayValue) });
              });
              stockInfo = { headers: hd, qtyCol: qtyId || null, rawRows: resS ? resS.rawCount : scrapedStocks.length, skippedEmpty: resS ? resS.skippedEmpty : 0, samples, count: stocks.length };
            }
          }
        }
      } catch (e) { stockInfo = { error: String((e && e.message) || e) }; }
      /* بازگشت به تب «موقعیت‌های اختیار» */
      try { const back = tabBtns().find((b) => norm(b.textContent).includes(norm('موقعیت های اختیار'))); if (back) press(back); } catch (e) {}
      return { ok: true, rows: out.concat(stocks), count: out.length + stocks.length, at: Date.now(), optionCount: out.length, stockCount: stocks.length, headers: optHeaders, stockInfo };
    } catch (e) {
      return fail('READ_FAILED', 'خواندن موقعیت‌ها ناموفق بود: ' + (e && e.message || e));
    } finally {
      if (location.hash !== prevHash) { location.hash = prevHash; }
      busy = false;
    }
  }

  // ---- باز کردن پنجره‌های شناور آفست و سفارش برای ساق‌های اختیار و سهم پایه
  function getRowSetBySymbol(targetNorm, root) {
    const scope = root || document;
    const mapBy = (sel) => {
      const m = new Map(), list = Array.from(scope.querySelectorAll(sel));
      list.forEach((r, i) => {
        const rid = r.getAttribute('row-id');
        const rix = r.getAttribute('row-index');
        const k = rid ? 'id:' + rid : (rix != null ? 'ix:' + rix : 'o:' + i);
        m.set(k, { el: r, rid, rix });
      });
      return m;
    };
    const prMap = mapBy('.ag-pinned-right-cols-container .ag-row');
    const crMap = mapBy('.ag-center-cols-container .ag-row');
    const lrMap = mapBy('.ag-pinned-left-cols-container .ag-row');
    const matchNodeSym = (rowEl) => {
      if (!rowEl) return '';
      const symNode = rowEl.querySelector('[col-id="instrumentName"] section span[contenttype]')
        || rowEl.querySelector('[col-id="instrumentName"] .ag-cell-value')
        || rowEl.querySelector('[col-id="instrument"] .ag-cell-value')
        || rowEl.querySelector('[col-id="lVal18AFC"] .ag-cell-value')
        || rowEl.querySelector('[col-id="symbol"] .ag-cell-value')
        || rowEl.querySelector('.ag-cell-value')
        || rowEl;
      return String((symNode && symNode.textContent) || '').trim();
    };
    for (const [k, prInfo] of prMap.entries()) {
      const pr = prInfo.el;
      const symTxt = matchNodeSym(pr);
      if (!symTxt || norm(symTxt) !== targetNorm) continue;
      let cr = crMap.get(k)?.el || null;
      let lr = lrMap.get(k)?.el || null;
      if (!cr && prInfo.rix != null) {
        for (const c of crMap.values()) { if (c.rix === prInfo.rix) { cr = c.el; break; } }
      }
      if (!lr && prInfo.rix != null) {
        for (const l of lrMap.values()) { if (l.rix === prInfo.rix) { lr = l.el; break; } }
      }
      return { sym: symTxt, pr, cr, lr };
    }
    if (!prMap.size) {
      for (const [k, crInfo] of crMap.entries()) {
        const cr = crInfo.el;
        const symTxt = matchNodeSym(cr);
        if (!symTxt || norm(symTxt) !== targetNorm) continue;
        let lr = lrMap.get(k)?.el || null;
        if (!lr && crInfo.rix != null) {
          for (const l of lrMap.values()) { if (l.rix === crInfo.rix) { lr = l.el; break; } }
        }
        return { sym: symTxt, pr: null, cr, lr };
      }
    }
    return null;
  }

  async function findGridRowBySymbol(grid, sym) {
    const targetNorm = norm(sym);
    if (!targetNorm || !grid) return null;
    const root = (grid.closest && grid.closest('.ag-root-wrapper')) || document;
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event('scroll'));
    await sleep(220);
    let found = getRowSetBySymbol(targetNorm, root);
    if (found) return found;
    const step = Math.max(100, Math.floor((grid.clientHeight || 280) * 0.5));
    for (let k = 0; k < 200; k++) {
      const maxTop = Math.max(0, grid.scrollHeight - grid.clientHeight);
      if (grid.scrollTop >= maxTop - 2) break;
      grid.scrollTop = Math.min(maxTop, grid.scrollTop + step);
      grid.dispatchEvent(new Event('scroll'));
      await sleep(220);
      found = getRowSetBySymbol(targetNorm, root);
      if (found) return found;
    }
    return null;
  }

  async function switchPosSubTab(kind) {
    const tabBtns = () => Array.from(document.querySelectorAll(SEL.posTab));
    const tabBtn = await waitUntil(() => {
      const btns = tabBtns();
      return kind === 'S'
        ? btns.find((b) => /پورتفوی|پرتفوی|پورتفولیو|پرتفولیو/.test(norm(b.textContent)))
        : btns.find((b) => norm(b.textContent).includes(norm('موقعیت های اختیار')));
    }, 10000, 150).catch(() => null);
    if (!tabBtn) return fail('TAB_NOT_FOUND', kind === 'S' ? 'تب «پورتفوی» پیدا نشد' : 'تب «موقعیت‌های اختیار» پیدا نشد');
    press(tabBtn);
    await sleep(220);
    const pred = (hm) => kind === 'O'
      ? (hm.strikePrice !== undefined || hm.optionSide !== undefined)
      : (!hm.optionSide && !hm.strikePrice && (hm.instrumentName !== undefined || hm.instrument !== undefined || hm.lVal18AFC !== undefined || hm.symbol !== undefined || hm.quantity !== undefined || Object.keys(hm).length >= 3));
    const gObj = await waitUntil(() => findPosGrid(pred), 10000, 120).catch(() => null);
    if (!gObj || !gObj.grid) return fail('GRID_NOT_FOUND', 'جدول موقعیت‌ها بارگذاری نشد');
    await waitGridSettled(gObj.root, 6500);
    return { ok: true, grid: gObj.grid, root: gObj.root };
  }

  async function fillFloatingModal(modal, leg, warnings) {
    const ready = await waitUntil(() => {
      const lblEl = modal.querySelector('client-option-instruments-favorites-item-header label');
      const lbl = lblEl ? lblEl.textContent.trim() : '';
      const qInp = modal.querySelector('client-trade-ui-input-quantity-advance-compact input');
      return lbl && lbl !== '-' && qInp ? { lbl, qInp } : null;
    }, 8500, 80).catch(() => null);
    if (!ready) return { ok: false, message: 'اطلاعات پنجره‌ی شناور «' + leg.symbol + '» بارگذاری نشد' };

    if (norm(ready.lbl) !== norm(leg.symbol)) {
      warnings.push('عنوان پنجره‌ی بازشده («' + ready.lbl + '») با «' + leg.symbol + '» یکسان نبود؛ دستی بررسی کنید');
    }

    const tabSel = leg.orderSide === 'sell' ? '[data-testid="trade-tabs-cell"]' : '[data-testid="trade-tabs-buy"]';
    const sideTab = modal.querySelector(tabSel);
    if (sideTab && !sideTab.classList.contains('-is-active')) {
      sideTab.click();
      await waitUntil(() => sideTab.classList.contains('-is-active'), 1800, 50).catch(() => {});
      await sleep(120);
    }

    let fillPx = 0;
    if (leg.priceLocked && Number(leg.price) > 0) {
      fillPx = Math.round(Number(leg.price));
    } else {
      const qSel = leg.orderSide === 'sell'
        ? 'ul.-is-buy li:first-child .-is-price .c-number'
        : 'ul.-is-sell li:first-child .-is-price .c-number';
      const qEl = modal.querySelector(qSel);
      const qPx = qEl ? toNum(qEl.textContent) : 0;
      if (qPx > 0) fillPx = Math.round(qPx);
      else if (Number(leg.price) > 0) fillPx = Math.round(Number(leg.price));
      else {
        const lastEl = modal.querySelector('c-k-stock-value .c-number');
        const lastPx = lastEl ? toNum(lastEl.textContent) : 0;
        if (lastPx > 0) fillPx = Math.round(lastPx);
      }
    }

    const qtyInp = await waitUntil(() => modal.querySelector('client-trade-ui-input-quantity-advance-compact input'), 2500, 60).catch(() => null);
    const pxInp = modal.querySelector('client-trade-ui-input-price-advance-compact input');
    if (qtyInp) setVal(qtyInp, Math.round(Number(leg.quantity)));
    else warnings.push('کادر تعداد برای «' + leg.symbol + '» پیدا نشد');
    if (pxInp && fillPx > 0) setVal(pxInp, fillPx);
    else if (!fillPx) warnings.push('قیمت لحظه‌ای برای «' + leg.symbol + '» در دسترس نبود؛ قیمت را دستی وارد کنید');
    else warnings.push('کادر قیمت برای «' + leg.symbol + '» پیدا نشد');

    await sleep(150);
    return { ok: true, modal, symbol: leg.symbol, price: fillPx, quantity: Math.round(Number(leg.quantity)), orderSide: leg.orderSide };
  }

  async function openAndFillFloating(rowSet, leg, assetKind, warnings, usedModals) {
    const beforeModals = new Set(document.querySelectorAll('client-option-instrument-favorites-item'));
    const targetCell = (rowSet.cr && rowSet.cr.querySelector('.ag-cell')) || (rowSet.pr && rowSet.pr.querySelector('.ag-cell'));
    let triggered = false;
    if (targetCell) {
      try { targetCell.scrollIntoView({ block: 'nearest' }); } catch (e) {}
      await sleep(70);
      const rect = targetCell.getBoundingClientRect();
      targetCell.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, view: window, button: 2, buttons: 2, which: 3,
        clientX: rect.left + Math.min(40, Math.max(8, rect.width / 2)),
        clientY: rect.top + Math.max(8, rect.height / 2)
      }));
      const opt = await waitUntil(() => Array.from(document.querySelectorAll('.ag-menu .ag-menu-option'))
        .find((o) => norm(o.textContent).includes(norm('شناور در صفحه'))), 2200, 60).catch(() => null);
      if (opt) { opt.click(); triggered = true; }
    }
    if (!triggered && assetKind === 'O' && rowSet.lr && !leg.preferExactTrigger) {
      const offBtn = Array.from(rowSet.lr.querySelectorAll('client-option-positions-operation-renderer span, span'))
        .find((s) => norm(s.textContent) === norm('آفست'));
      if (offBtn) { offBtn.click(); triggered = true; }
    }
    if (!triggered) return { ok: false, message: 'منوی «شناور در صفحه» برای «' + leg.symbol + '» باز نشد' };

    const modal = await waitUntil(() => Array.from(document.querySelectorAll('client-option-instrument-favorites-item'))
      .find((m) => !beforeModals.has(m)), 5000, 70).catch(() => null);
    if (!modal) return { ok: false, message: 'پنجره‌ی شناور برای «' + leg.symbol + '» باز نشد' };
    if (usedModals) usedModals.add(modal);

    return fillFloatingModal(modal, leg, warnings);
  }

  async function tryOpenViaStrategyFormButton(leg, warnings, usedModals, usedRowEls) {
    const targetNorm = norm(leg.symbol);
    const rowEls = Array.from(document.querySelectorAll(SEL.rowBody));
    const rowMatches = (el) => {
      const tEl = el.querySelector(SEL.title) || el.querySelector('.instrument-title');
      const txt = tEl ? tEl.textContent.trim() : '';
      return txt && norm(txt) === targetNorm;
    };
    const rowEl = rowEls.find((el) => (!usedRowEls || !usedRowEls.has(el)) && rowMatches(el))
      || rowEls.find(rowMatches);
    if (!rowEl) return null;

    const findLayerBtn = () => {
      const direct = rowEl.querySelector('button[iconname="layer-outlined"], [iconname="layer-outlined"]');
      if (direct) return direct;
      const itemWrap = rowEl.closest('.o-item-row');
      if (itemWrap && itemWrap.querySelectorAll(SEL.rowBody).length === 1) {
        return itemWrap.querySelector('button[iconname="layer-outlined"], [iconname="layer-outlined"]');
      }
      return null;
    };

    const btn = await waitUntil(findLayerBtn, 1800, 60).catch(() => null);
    if (!btn) return null;

    if (usedRowEls) usedRowEls.add(rowEl);
    try { btn.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    await sleep(50);

    const beforeModals = new Set(document.querySelectorAll('client-option-instrument-favorites-item'));
    btn.click();
    let modal = await waitUntil(() => Array.from(document.querySelectorAll('client-option-instrument-favorites-item'))
      .find((m) => !beforeModals.has(m)), 4500, 70).catch(() => null);
    if (!modal) {
      press(btn);
      modal = await waitUntil(() => Array.from(document.querySelectorAll('client-option-instrument-favorites-item'))
        .find((m) => !beforeModals.has(m)), 2500, 70).catch(() => null);
    }
    if (!modal) return { ok: false, message: 'پنجره‌ی سفارش برای «' + leg.symbol + '» پس از کلیک دکمه ساق باز نشد' };
    if (usedModals) usedModals.add(modal);
    return fillFloatingModal(modal, leg, warnings);
  }

  async function openFloatingOrdersCore(legsReq, opts) {
    const warnings = (opts && Array.isArray(opts.sharedWarnings)) ? opts.sharedWarnings : [];
    const results = [], usedModals = new Set(), usedRowEls = new Set(), doneIdx = new Set();
    if (!Array.isArray(legsReq) || !legsReq.length) {
      return { ok: false, error: 'NO_LEGS', message: 'ساقی برای سفارش وجود ندارد', opened: 0, total: 0, results, missing: [], warnings };
    }
    const formOnly = !!(opts && opts.formOnly);
    const preferFormFirst = formOnly || !!(opts && opts.preferFormFirst);
    const scannedGrids = new Set();
    T('شروع باز کردن پنجره‌های سفارش: ' + legsReq.length + ' ساق');

    const tryFromStrategyForm = async () => {
      for (let i = 0; i < legsReq.length; i++) {
        if (doneIdx.has(i)) continue;
        const r = await tryOpenViaStrategyFormButton(legsReq[i], warnings, usedModals, usedRowEls);
        if (r && r.ok) { doneIdx.add(i); results.push(r); await sleep(150); }
        else if (r && r.message) { warnings.push(r.message); }
      }
    };

    const tryFromVisibleGrids = async () => {
      const visibleGrids = Array.from(document.querySelectorAll(SEL.grid)).filter((g) => g.offsetParent !== null);
      for (const grid of visibleGrids) {
        if (doneIdx.size >= legsReq.length) break;
        scannedGrids.add(grid);
        let scrolled = false;
        for (let i = 0; i < legsReq.length; i++) {
          if (doneIdx.has(i)) continue;
          const leg = legsReq[i];
          const rowSet = await findGridRowBySymbol(grid, leg.symbol);
          scrolled = true;
          if (!rowSet) continue;
          const r = await openAndFillFloating(rowSet, leg, leg.assetType, warnings, usedModals);
          if (r.ok) { doneIdx.add(i); results.push(r); }
          else warnings.push(r.message);
          await sleep(160);
        }
        if (scrolled) { try { grid.scrollTop = 0; } catch (e) {} }
      }
    };

    if (preferFormFirst) {
      await tryFromStrategyForm();
      if (!formOnly && doneIdx.size < legsReq.length) await tryFromVisibleGrids();
    } else {
      await tryFromVisibleGrids();
      if (doneIdx.size < legsReq.length) await tryFromStrategyForm();
    }

    // ۳) جستجو در تب‌های «موقعیت‌های اختیار» و «پورتفوی» (فقط در حالت درخواست دستی از HUD و اگر ساقی باقی مانده باشد)
    if (!formOnly && doneIdx.size < legsReq.length && document.querySelectorAll(SEL.posTab).length) {
      const tryTabs = [
        { kind: 'O', title: 'موقعیت‌های اختیار', match: (l) => l.assetType !== 'S' },
        { kind: 'S', title: 'پورتفوی', match: (l) => l.assetType === 'S' }
      ];
      for (const grp of tryTabs) {
        const pending = [];
        for (let i = 0; i < legsReq.length; i++) {
          if (!doneIdx.has(i) && grp.match(legsReq[i])) pending.push(i);
        }
        if (!pending.length) continue;
        const sub = await switchPosSubTab(grp.kind);
        if (!sub.ok) continue;
        const grid = sub.grid;
        if (scannedGrids.has(grid)) continue;
        scannedGrids.add(grid);
        for (const i of pending) {
          const leg = legsReq[i];
          const rowSet = await findGridRowBySymbol(grid, leg.symbol);
          if (!rowSet) continue;
          const r = await openAndFillFloating(rowSet, leg, grp.kind, warnings, usedModals);
          if (r.ok) { doneIdx.add(i); results.push(r); }
          else warnings.push(r.message);
          await sleep(160);
        }
        try { grid.scrollTop = 0; } catch (e) {}
      }
    }

    const missing = [];
    for (let i = 0; i < legsReq.length; i++) {
      if (!doneIdx.has(i)) missing.push(legsReq[i].symbol);
    }
    if (!doneIdx.size) {
      return { ok: false, error: 'HUD_ORDER_NOT_FOUND', message: 'نمادها در جدول‌های صفحه یا فرم برآورد پیدا نشدند', opened: 0, total: legsReq.length, results, missing, warnings };
    }
    return { ok: true, opened: doneIdx.size, total: legsReq.length, results, missing, warnings };
  }

  async function openFloatingOrdersFromHud(legsReq) {
    if (busy) return fail('BUSY', 'عملیات قبلی هنوز در حال انجام است');
    if (isLogin()) return fail('LOGIN_REQUIRED', 'ابتدا در کارگزاری وارد شوید');
    if (!Array.isArray(legsReq) || !legsReq.length) return fail('NO_LEGS', 'ساقی برای سفارش وجود ندارد');
    busy = true;
    trace = []; t0 = Date.now();
    try {
      return await openFloatingOrdersCore(legsReq, { preferFormFirst: true });
    } catch (e) {
      return fail('HUD_ORDER_FAILED', 'خطا در باز کردن پنجره سفارش: ' + ((e && e.message) || e), { opened: 0, total: legsReq.length, warnings: [] });
    } finally {
      busy = false;
    }
  }

  async function offsetPositions(p) {
    if (busy) return fail('BUSY', 'عملیات قبلی هنوز در حال انجام است');
    if (isLogin()) return fail('LOGIN_REQUIRED', 'ابتدا در کارگزاری وارد شوید');
    const legs = Array.isArray(p && p.legs) ? p.legs : [];
    if (!legs.length) return fail('NO_LEGS', 'هیچ ساق بازی برای آفست ارسال نشد');
    busy = true;
    trace = []; t0 = Date.now(); T('شروع آفست سریع: ' + legs.length + ' ساق');
    const warnings = [], results = [];
    let opened = 0;
    try {
      const nav = await toStrategy();
      if (!nav.ok) return nav;
      const groups = [
        { kind: 'O', title: 'موقعیت‌های اختیار', items: legs.filter((l) => l.assetType !== 'S') },
        { kind: 'S', title: 'پورتفوی', items: legs.filter((l) => l.assetType === 'S') }
      ];
      for (const grp of groups) {
        if (!grp.items.length) continue;
        const sub = await switchPosSubTab(grp.kind);
        if (!sub.ok) {
          warnings.push(sub.message || ('تب «' + grp.title + '» باز نشد'));
          continue;
        }
        const grid = sub.grid;
        for (const leg of grp.items) {
          const rowSet = await findGridRowBySymbol(grid, leg.symbol);
          if (!rowSet) {
            warnings.push('نماد «' + leg.symbol + '» در تب «' + grp.title + '» کارگزاری پیدا نشد');
            continue;
          }
          const r = await openAndFillFloating(rowSet, leg, grp.kind, warnings);
          if (r.ok) { opened++; results.push(r); }
          else { warnings.push(r.message); }
          await sleep(160);
        }
        try { grid.scrollTop = 0; } catch (e) {}
      }
      if (!opened) {
        return fail('OFFSET_NONE_OPENED', warnings[0] || 'هیچ پنجره‌ی آفستی در کارگزاری باز نشد', { warnings, opened: 0, total: legs.length });
      }
      if (p && p.chartMeta && Array.isArray(p.chartMeta.legs) && p.chartMeta.legs.length) {
        setTimeout(() => { try { hudOpen(p.chartMeta); } catch (e) {} }, 60);
      }
      return { ok: true, opened, total: legs.length, results, warnings };
    } catch (e) {
      return fail('OFFSET_FAILED', 'خطا در باز کردن پنجره‌های آفست: ' + ((e && e.message) || e), { warnings, opened, total: legs.length });
    } finally {
      busy = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'GET_TRACE') { sendResponse({ ok: true, trace: trace.slice(), busy: busy }); return; }
    const run = {
      PING_BROKER: async () => Object.assign({ ok: true }, state()),
      NAVIGATE_TO_STRATEGY: navigate,
      FILL_STRATEGY: () => fill(msg.payload),
      READ_POSITIONS: readPositions,
      OFFSET_POSITIONS: () => offsetPositions(msg.payload),
      OPEN_HUD: () => openHudFromAction(msg.payload)
    }[msg && msg.type];
    if (!run) { sendResponse(fail('UNKNOWN_TYPE', 'پیام ناشناخته')); return; }
    run(msg.payload || {}).then((r) => sendResponse((msg.type === 'FILL_STRATEGY' || msg.type === 'OFFSET_POSITIONS') && r ? Object.assign(r, { trace: trace.slice() }) : r), (e) => sendResponse(fail('BROKER_ERROR', String((e && e.message) || e))));
    return true;
  });

  // =========================================================================
  // پنجره‌های شناور نمودار زنده سود و زیان در کارگزاری (بدون توکن و بدون وب‌سوکت)
  // =========================================================================
  const PUB_API = 'https://khobregan.tsetab.ir/api/red/api/PublicMessages';
  const HUD_STORE_LIST = 'oy_broker_hud_list_v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const instCache = new Map();
  const HUDS = [];
  const hudAllQuotes = new Map();
  let hudZ = 2147483000;
  let hudSeq = 0;
  let hudPollTimer = null;
  let hudInFlight = false;
  let hudRestoring = false;

  const fa = (v, d) => {
    if (!Number.isFinite(v)) return '—';
    return v.toLocaleString('fa-IR', { maximumFractionDigits: d == null ? 0 : d });
  };
  const money = (v) => {
    if (!Number.isFinite(v)) return '—';
    return v < 0 ? '\u2066−' + fa(Math.abs(Math.round(v))) + '\u2069' : fa(Math.abs(Math.round(v)));
  };
  const pctStr = (v, d) => {
    if (!Number.isFinite(v)) return '—';
    const s = fa(Math.abs(v), d == null ? 2 : d) + '٪';
    return v < 0 ? '\u2066−' + s + '\u2069' : s;
  };
  const fmtClock = (hEven) => {
    const s = String(hEven || '').replace(/\D/g, '');
    if (s.length < 5) return '';
    const p = s.padStart(6, '0');
    return p.slice(0, 2) + ':' + p.slice(2, 4) + ':' + p.slice(4, 6);
  };
  const escHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  async function pubSearchInstrument(sym, preferStock) {
    const clean = String(sym || '').trim();
    if (!clean) return null;
    const key = (preferStock ? 'S|' : 'A|') + norm(clean);
    if (instCache.has(key)) return instCache.get(key);
    const url = PUB_API + '/SearchInstruments?filter=' + encodeURIComponent(clean) +
      '&marketType=Stock&marketType=Option&marketType=OptionEnergy&marketType=Other';
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP_' + res.status);
    const json = await res.json();
    const list = (json && json.response && Array.isArray(json.response.data)) ? json.response.data : [];
    const target = norm(clean);
    let hit = null;
    if (preferStock) {
      hit = list.find((x) => norm(x.lVal18) === target && (x.marketType === 'Stock' || x.marketType === 'Other'))
        || list.find((x) => norm(x.lVal18) === target)
        || null;
    } else {
      hit = list.find((x) => norm(x.lVal18) === target) || null;
    }
    if (hit && hit.instrumentId) {
      instCache.set(key, hit);
      return hit;
    }
    return null;
  }

  function guessStockNameFromTitle(lVal30) {
    const t = String(lVal30 || '').trim();
    const m = t.match(/^اختیار\s*[خف]\s+([^-–—]+)/);
    return m ? m[1].trim() : '';
  }

  function jalaliToDaysLeft(str) {
    const m = norm(str).match(/(\d{2,4})\/(\d{1,2})\/(\d{1,2})/);
    if (!m) return null;
    let jy = parseInt(m[1], 10);
    if (jy < 100) jy += 1400;
    const jm = parseInt(m[2], 10), jd = parseInt(m[3], 10);
    if (!(jy >= 1390 && jm >= 1 && jm <= 12 && jd >= 1 && jd <= 31)) return null;
    let gy = jy <= 979 ? 621 : 1600;
    const j = jy <= 979 ? jy : jy - 979;
    let days = (365 * j) + Math.floor(j / 33) * 8 + Math.floor(((j % 33) + 3) / 4) + 78 + jd + (jm < 7 ? (jm - 1) * 31 : ((jm - 7) * 30) + 186);
    gy += 400 * Math.floor(days / 146097); days %= 146097;
    if (days > 36524) { gy += 100 * Math.floor(--days / 36524); days %= 36524; if (days >= 365) days++; }
    gy += 4 * Math.floor(days / 1461); days %= 1461;
    gy += Math.floor((days - 1) / 365);
    if (days > 365) days = (days - 1) % 365;
    let gd = days + 1, gm;
    const sal = [0, 31, ((gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    for (gm = 1; gm <= 12 && gd > sal[gm]; gm++) gd -= sal[gm];
    const expMs = Date.UTC(gy, gm - 1, gd);
    const now = new Date();
    const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return Math.max(0, Math.round((expMs - todayMs) / 86400000));
  }

  function parseLval30Meta(item, sym) {
    if (!item) return null;
    const lVal30 = String(item.lVal30 || '').trim();
    const isOpt = (item.marketType === 'Option' || item.marketType === 'OptionEnergy') || /^اختیار/.test(lVal30);
    if (!isOpt) {
      return {
        symbol: String(item.lVal18 || sym || '').trim(),
        type: 'S',
        K: null,
        size: 1,
        stockName: String(item.lVal18 || sym || '').trim(),
        days: null
      };
    }
    const m = lVal30.match(/^اختیار\s*([خف])\s+([^-–—]+)[-\s]+([\d,٬۰-۹]+)(?:[-\s]+([\d\/۰-۹]+))?/);
    const type = m ? (m[1] === 'ف' ? 'P' : 'C') : (String(sym || '').startsWith('ط') ? 'P' : 'C');
    const stockName = m ? m[2].trim() : guessStockNameFromTitle(lVal30);
    const K = (m && toNum(m[3])) || Number(item.strikePrice) || 0;
    const size = Number(item.contractSize) > 0 ? Number(item.contractSize) : 1000;
    const days = m && m[4] ? jalaliToDaysLeft(m[4]) : null;
    return {
      symbol: String(item.lVal18 || sym || '').trim(),
      type,
      K,
      size,
      stockName,
      days
    };
  }

  async function lookupIdbContracts(symbols) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'BROKER_LOOKUP_CONTRACTS', symbols });
      return (res && res.ok && res.map) ? res.map : {};
    } catch (e) { return {}; }
  }

  async function resolveSingleLegMeta(symbol, side, qty, idbMap) {
    const clean = String(symbol || '').trim();
    if (!clean) return null;
    const k = norm(clean);
    const cached = idbMap && idbMap[k];
    if (cached && cached.K > 0) {
      return {
        leg: {
          symbol: cached.symbol || clean,
          type: cached.type === 'P' ? 'P' : 'C',
          side: side === -1 ? -1 : 1,
          K: Number(cached.K),
          prem: 0,
          qty: Math.max(1, Math.round(Number(qty) || 1)),
          days: Number.isFinite(Number(cached.days)) ? Number(cached.days) : null
        },
        size: Number(cached.size) > 0 ? Number(cached.size) : 1000,
        stockName: cached.stockName || ''
      };
    }
    let item = null;
    try { item = await pubSearchInstrument(clean, false); } catch (e) {}
    const parsed = parseLval30Meta(item, clean);
    if (!parsed) return null;
    if (parsed.type !== 'S' && !(parsed.K > 0)) return null;
    return {
      leg: {
        symbol: parsed.symbol || clean,
        type: parsed.type,
        side: side === -1 ? -1 : 1,
        K: parsed.type === 'S' ? null : parsed.K,
        prem: 0,
        qty: Math.max(1, Math.round(Number(qty) || 1)),
        days: parsed.type === 'S' ? null : parsed.days
      },
      size: parsed.size || 1000,
      stockName: parsed.stockName || ''
    };
  }

  async function scrapeStrategyFormMeta() {
    if (!isStrategy()) return null;
    const rowEls = rows().filter((r) => {
      const sp = r.querySelector(SEL.title);
      return sp && sp.textContent.trim();
    });
    if (!rowEls.length) return null;
    const rawLegs = rowEls.map((r) => {
      const sym = r.querySelector(SEL.title).textContent.trim();
      const qInp = r.querySelector(SEL.qty);
      const qty = Math.max(1, Math.round(toNum(qInp ? qInp.value : '1')) || 1);
      const isBuy = !!r.querySelector(SEL.side + ' div.buy.-isActive');
      return { symbol: sym, side: isBuy ? 1 : -1, qty };
    }).filter((x) => x.symbol);
    if (!rawLegs.length) return null;

    const idbMap = await lookupIdbContracts(rawLegs.map((x) => x.symbol));
    const legs = [];
    let size = 1000, stockName = '';
    for (const rl of rawLegs) {
      const resolved = await resolveSingleLegMeta(rl.symbol, rl.side, rl.qty, idbMap);
      if (!resolved) continue;
      legs.push(resolved.leg);
      if (resolved.leg.type !== 'S' && resolved.size > 0) size = resolved.size;
      if (!stockName && resolved.stockName) stockName = resolved.stockName;
    }
    if (!legs.length) return null;
    const hdr = document.querySelector(SEL.headerTitle);
    const title = (hdr && hdr.value && hdr.value.trim()) ? hdr.value.trim() : 'استراتژی کارگزاری';
    return {
      title,
      stockName,
      size,
      ref: 0,
      feeEntry: true,
      feeEx: true,
      exMode: 'all',
      legs
    };
  }

  async function pubFetchBatch(instrumentIds) {
    const ids = Array.from(new Set((instrumentIds || []).filter(Boolean)));
    if (!ids.length) return { limits: new Map(), trades: new Map() };
    const body = JSON.stringify({ instrumentIds: ids });
    const opts = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    };
    const [limRes, trdRes] = await Promise.all([
      fetch(PUB_API + '/GetBestLimits', opts),
      fetch(PUB_API + '/InstTrades', opts)
    ]);
    if (!limRes.ok) throw new Error('LIMITS_HTTP_' + limRes.status);
    if (!trdRes.ok) throw new Error('TRADES_HTTP_' + trdRes.status);
    const [limJson, trdJson] = await Promise.all([limRes.json(), trdRes.json()]);
    const limits = new Map();
    const limData = (limJson && limJson.response && Array.isArray(limJson.response.data)) ? limJson.response.data : [];
    limData.forEach((row) => {
      if (!row || !row.instrumentId) return;
      const arr = Array.isArray(row.data) ? row.data : [];
      const top = arr.find((d) => d && d.index === 1) || arr[0] || null;
      if (top) {
        limits.set(row.instrumentId, {
          bid: Number(top.pMeDem) || 0,
          bidQty: Number(top.qTitMeDem) || 0,
          ask: Number(top.pMeOf) || 0,
          askQty: Number(top.qTitMeOf) || 0
        });
      }
    });
    const trades = new Map();
    const trdData = (trdJson && trdJson.response && Array.isArray(trdJson.response.data)) ? trdJson.response.data : [];
    trdData.forEach((row) => {
      if (!row || !row.instrumentId) return;
      trades.set(row.instrumentId, {
        last: Number(row.pDrCotVal) || 0,
        close: Number(row.pClosing) || 0,
        yesterday: Number(row.yesterdayPrice) || 0,
        hEven: row.hEven || ''
      });
    });
    return { limits, trades };
  }

  function hudDefaultRates(r) {
    const d = { stBuyFee: 0.3712, stSellFee: 0.88, optBuyFee: 0.1, optSellFee: 0.1, exFee: 0.05, transferFee: 0.5, defFee: 0.1 };
    if (!r || typeof r !== 'object') return d;
    Object.keys(d).forEach((k) => { if (Number.isFinite(Number(r[k]))) d[k] = Number(r[k]); });
    return d;
  }

  function hudExCost(l, q, R) {
    const Kq = (l.K || 0) * q;
    let c = (R.exFee || 0) / 100 * Kq;
    if ((l.type === 'C' && l.side === -1) || (l.type === 'P' && l.side === 1)) {
      c += (R.transferFee || 0) / 100 * Kq;
    }
    return c;
  }

  function hudPnlParts(st, S, fe, fx) {
    const R = st.rates, sz = st.size > 0 ? st.size : 1, all = st.exMode !== 'itm';
    return st.legs.map((l) => {
      const s = l.side, prem = Number.isFinite(l.livePrem) ? l.livePrem : (Number(l.sentPrem) || 0);
      let total = 0;
      if (l.type === 'S') {
        const n = l.qty;
        total += s * (S - prem) * n;
        if (fe) total -= (s === 1 ? R.stBuyFee : R.stSellFee) / 100 * prem * n;
        return total;
      }
      const q = l.qty * sz;
      const intr = l.type === 'C' ? Math.max(S - l.K, 0) : Math.max(l.K - S, 0);
      total += s * (intr - prem) * q;
      if (fe) total -= (s === 1 ? R.optBuyFee : R.optSellFee) / 100 * prem * q;
      if (fx && (all || intr > 0)) total -= hudExCost(l, q, R);
      return total;
    });
  }

  function hudPnl(st, S, fe, fx) {
    let t = 0;
    const arr = hudPnlParts(st, S, fe, fx);
    for (let i = 0; i < arr.length; i++) t += arr[i];
    return t;
  }

  function hudLegCash(st, l, fe) {
    const R = st.rates, isS = l.type === 'S', sz = st.size > 0 ? st.size : 1;
    const q = isS ? l.qty : l.qty * sz;
    const prem = Number.isFinite(l.livePrem) ? l.livePrem : (Number(l.sentPrem) || 0);
    const V = prem * q;
    const rate = isS ? (l.side === 1 ? R.stBuyFee : R.stSellFee) : (l.side === 1 ? R.optBuyFee : R.optSellFee);
    const fee = fe ? V * rate / 100 : 0;
    return -l.side * V - fee;
  }

  function hudCalcStats(st) {
    const L = st.legs, sz = st.size > 0 ? st.size : 1, fe = st.feeEntry, fx = st.feeEx;
    const f = (x) => hudPnl(st, x, fe, fx);
    const g = (x) => hudPnl(st, x, false, false);
    let maxK = 1, shares = 0, net = 0;
    L.forEach((l) => {
      const prem = Number.isFinite(l.livePrem) ? l.livePrem : (Number(l.sentPrem) || 0);
      const p = l.type === 'S' ? prem : (l.K || 0);
      if (p > maxK) maxK = p;
      shares += l.type === 'S' ? l.qty : l.qty * sz;
      net += hudLegCash(st, l, fe);
    });
    const H = maxK * 3, eps = H * 1e-9, pts = [0];
    L.forEach((l) => { if (l.type !== 'S' && Number.isFinite(l.K) && l.K > 0 && l.K < H) pts.push(l.K); });
    pts.push(H);
    pts.sort((x, y) => x - y);
    const P = [];
    pts.forEach((x) => { if (!P.length || x - P[P.length - 1] > eps * 4) P.push(x); });
    const smp = [];
    let best = -Infinity, worst = Infinity, gb = -Infinity, gw = Infinity;
    const add = (x, v) => { smp.push([x, v]); if (v > best) best = v; if (v < worst) worst = v; };
    P.forEach((x, k) => {
      const gv = g(x); if (gv > gb) gb = gv; if (gv < gw) gw = gv;
      if (k === 0 || k === P.length - 1) { add(x, f(x)); return; }
      add(x, f(x - eps)); add(x, f(x)); add(x, f(x + eps));
    });
    const slope = f(H * 2) - f(H), thr = 1e-6 * H * Math.max(shares, 1);
    let sc = 1;
    smp.forEach((q) => { sc = Math.max(sc, Math.abs(q[1])); });
    const zt = sc * 1e-9, jt = sc * 1e-6;
    const sg = (v) => Math.abs(v) <= zt ? 0 : (v > 0 ? 1 : -1);
    const bes = [], jumps = [];
    let lastS = 0, lastX = 0, lastV = 0, zeroX = null, px = null, pv = 0;
    smp.forEach((q) => {
      const x = q[0], v = q[1], s0 = sg(v);
      const jump = px != null && Math.abs(x - px) <= eps * 4 && Math.abs(v - pv) > jt;
      px = x; pv = v;
      if (s0 === 0) { if (zeroX == null) zeroX = x; return; }
      if (lastS !== 0) {
        if (zeroX != null) bes.push(zeroX);
        else if (s0 !== lastS) { if (jump) jumps.push(x); else bes.push(lastX + lastV / (lastV - v) * (x - lastX)); }
      }
      lastS = s0; lastX = x; lastV = v; zeroX = null;
    });
    const tS = Math.abs(slope) > thr ? (slope > 0 ? 1 : -1) : 0, per = slope / H;
    if (lastS !== 0 && tS !== 0) {
      if (zeroX != null) bes.push(zeroX);
      else if (tS === -lastS) bes.push(lastX - lastV / per);
    }
    let base = net < 0 ? -net : NaN;
    if (!(base > 0) && !(slope < -thr) && worst < 0) base = -worst;
    if (!(base > 0)) base = NaN;
    let days = NaN;
    L.forEach((l) => { if (l.type !== 'S' && Number.isFinite(l.days) && l.days > 0 && !(days >= l.days)) days = l.days; });
    return { best, worst, unlimitedProfit: slope > thr, unlimitedLoss: slope < -thr, bes, jumps, net, base, days, grossBest: gb, grossWorst: gw };
  }

  function hudParseNum(str) {
    if (str == null) return NaN;
    let s = String(str).trim();
    if (!s) return NaN;
    const faDigits = '۰۱۲۳۴۵۶۷۸۹', arDigits = '٠١٢٣٤٥٦٧٨٩';
    s = s.replace(/[۰-۹]/g, (d) => String(faDigits.indexOf(d))).replace(/[٠-٩]/g, (d) => String(arDigits.indexOf(d)));
    s = s.replace(/[,٬\s\u200c]/g, '').replace(/[−–]/g, '-');
    if (!s || s === '-' || s === '.') return NaN;
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  }

  function hudCalcOffset(st) {
    const R = st.rates || hudDefaultRates(), sz = st.size > 0 ? st.size : 1;
    const realized = Number.isFinite(st.realizedPnl) ? st.realizedPnl : 0;
    let grossRem = 0, feRem = 0, fxRem = 0, netRem = 0, offCash = 0, missing = 0;
    const legRes = st.legs.map((l) => {
      const isS = l.type === 'S';
      const units = isS ? l.qty : l.qty * sz;
      const entryPx = Number(l.sentPrem) || 0;
      const exitPx = Number.isFinite(l.livePrem) && l.livePrem > 0 ? Number(l.livePrem) : 0;
      const feRate = isS ? (l.side === 1 ? R.stBuyFee : R.stSellFee) : (l.side === 1 ? R.optBuyFee : R.optSellFee);
      const fxRate = isS ? (l.side === 1 ? R.stSellFee : R.stBuyFee) : (l.side === 1 ? R.optSellFee : R.optBuyFee);
      const qScale = (Number.isFinite(l.origQty) && l.origQty > 0) ? (l.qty / l.origQty) : 1;
      const legFe = st.feeEntry ? (Number.isFinite(l.entryFeeRem) ? (l.entryFeeRem * qScale) : (feRate / 100 * entryPx * units)) : 0;
      feRem += legFe;
      if (!(exitPx > 0)) {
        missing++;
        return { exitPx: 0, gross: 0, fe: legFe, fx: 0, net: 0, cash: 0, ok: false };
      }
      const entryVal = Number.isFinite(l.entrySignedVal) ? (l.entrySignedVal * qScale) : (l.side * entryPx * units);
      const legGross = l.side * exitPx * units - entryVal;
      const legFx = st.feeEx ? (fxRate / 100 * exitPx * units) : 0;
      const legNet = legGross - legFe - legFx;
      const legCash = l.side * exitPx * units - legFx;
      grossRem += legGross;
      fxRem += legFx;
      netRem += legNet;
      offCash += legCash;
      return { exitPx, gross: legGross, fe: legFe, fx: legFx, net: legNet, cash: legCash, ok: true };
    });
    const totalNet = netRem + realized;
    const totalGross = grossRem + realized;
    const feesTotal = feRem + fxRem;
    let base = Number.isFinite(st.basis) && st.basis > 0 ? st.basis : NaN;
    if (!(base > 0)) {
      let sumCost = 0;
      st.legs.forEach((l) => {
        const units = l.type === 'S' ? l.qty : l.qty * sz;
        const qScale = (Number.isFinite(l.origQty) && l.origQty > 0) ? (l.qty / l.origQty) : 1;
        const ev = Number.isFinite(l.entrySignedVal) ? (l.entrySignedVal * qScale) : (l.side * (Number(l.sentPrem) || 0) * units);
        sumCost += Math.abs(ev);
      });
      if (sumCost > 0) base = sumCost;
    }
    let days = NaN;
    st.legs.forEach((l) => { if (l.type !== 'S' && Number.isFinite(l.days) && l.days > 0 && !(days >= l.days)) days = l.days; });
    return {
      mode: 'offset',
      grossRem, feRem, fxRem, netRem, offCash,
      realized, totalNet, totalGross, feesTotal,
      base, days, missing, legRes
    };
  }

  function hudRecordOffsetSample(hud, offObj) {
    if (!hud || !offObj) return;
    if (!Array.isArray(hud.history)) hud.history = [];
    const now = Date.now();
    const pnl = offObj.totalNet;
    const gross = offObj.totalGross;
    const fees = offObj.feesTotal;
    const last = hud.history.length ? hud.history[hud.history.length - 1] : null;
    if (!last || Math.abs(last.pnl - pnl) >= 0.5 || Math.abs(last.gross - gross) >= 0.5 || (now - last.t) >= 3000) {
      hud.history.push({ t: now, pnl, gross, fees });
      if (hud.history.length > 240) hud.history.splice(0, hud.history.length - 240);
    }
  }

  function hudNiceTicks(lo, hi, n) {
    const span = hi - lo;
    if (!(span > 0)) return [lo];
    let step = Math.pow(10, Math.floor(Math.log(span / n) / Math.LN10));
    const err = span / n / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) {
      out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return out;
  }

  function hudSvgEl(name, attrs, parent) {
    const e = document.createElementNS(SVG_NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function hudBasePrice(st) {
    if (Number.isFinite(st.spotRef) && st.spotRef > 0) return st.spotRef;
    const pts = [];
    st.legs.forEach((l) => {
      const p = l.type === 'S' ? (Number.isFinite(l.livePrem) ? l.livePrem : l.sentPrem) : l.K;
      if (Number.isFinite(p) && p > 0) pts.push(p);
    });
    if (!pts.length) return 1000;
    pts.sort((a, b) => a - b);
    return pts[Math.floor(pts.length / 2)];
  }

  function hudFitX(st, statObj) {
    const b = hudBasePrice(st), ks = [];
    st.legs.forEach((l) => {
      const p = l.type === 'S' ? (Number.isFinite(l.livePrem) ? l.livePrem : l.sentPrem) : l.K;
      if (Number.isFinite(p) && p > 0) ks.push(p);
    });
    if (Number.isFinite(st.spotRef) && st.spotRef > 0) ks.push(st.spotRef);
    (statObj.bes || []).forEach((v) => { if (Number.isFinite(v) && v > 0) ks.push(v); });
    if (!ks.length || !(b > 0)) return;
    const mn = Math.min.apply(null, ks), mx = Math.max.apply(null, ks), span = mx - mn, pad = Math.max(span * 0.3, b * 0.08);
    let a = ((mn - pad) / b - 1) * 100, z = ((mx + pad) / b - 1) * 100;
    if (z - a < 12) { const mid = (a + z) / 2; a = mid - 6; z = mid + 6; }
    a = Math.max(-100, Math.min(1000, Math.floor(a)));
    z = Math.max(-100, Math.min(1000, Math.ceil(z)));
    if (z - a < 2) z = Math.min(1000, a + 2);
    st.pLo = a; st.pHi = z;
  }

  function hudBringToFront(hud) {
    if (!hud || !hud.host) return;
    hud.host.style.zIndex = String(++hudZ);
  }

  function hudSaveAll() {
    if (hudRestoring) return;
    try {
      const list = HUDS
        .filter((h) => h && h.st && Array.isArray(h.st.legs) && h.st.legs.length)
        .slice(-12)
        .map((h) => {
          const rect = h.host.getBoundingClientRect();
          return {
            meta: h.rawMeta,
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: h.customWidth > 0 ? Math.round(h.customWidth) : Math.round(rect.width),
            height: h.customHeight > 0 ? Math.round(h.customHeight) : 0,
            minimized: !!h.minimized,
            wide: !!h.wide,
            paused: !!h.paused,
            priceMode: h.st ? h.st.priceMode : 'queue',
            feeEntry: h.st ? !!h.st.feeEntry : true,
            feeEx: h.st ? !!h.st.feeEx : true,
            lockedLegs: h.st && Array.isArray(h.st.legs)
              ? h.st.legs.map((l) => ({
                  locked: !!l.locked,
                  manualPrem: l.locked ? Number(l.manualPrem) || 0 : 0,
                  qty: Math.max(1, Math.round(Number(l.qty) || 1))
                }))
              : []
          };
        });
      sessionStorage.setItem(HUD_STORE_LIST, JSON.stringify(list));
    } catch (e) {}
  }

  function hudComputePos(opts) {
    const maxL = Math.max(8, window.innerWidth - 260);
    const maxT = Math.max(8, window.innerHeight - 80);
    if (opts && Number.isFinite(opts.left) && Number.isFinite(opts.top)) {
      return {
        left: Math.max(8, Math.min(maxL, Math.round(opts.left))),
        top: Math.max(8, Math.min(maxT, Math.round(opts.top)))
      };
    }
    if (HUDS.length > 0) {
      const prev = HUDS[HUDS.length - 1];
      const pr = prev.host.getBoundingClientRect();
      let nl = Math.round(pr.left) + 28;
      let nt = Math.round(pr.top) + 32;
      if (nl > maxL) nl = 16 + (HUDS.length % 4) * 26;
      if (nt > maxT) nt = 16 + (HUDS.length % 4) * 26;
      return { left: Math.max(8, nl), top: Math.max(8, nt) };
    }
    return { left: 14, top: 14 };
  }

  function hudCreateHost(opts) {
    const id = ++hudSeq;
    const pos = hudComputePos(opts);
    const wide = !!(opts && opts.wide);
    const maxVW = Math.max(380, window.innerWidth - 16);
    const maxVH = Math.max(300, window.innerHeight - 16);
    const customWidth = (opts && Number.isFinite(Number(opts.width)) && Number(opts.width) >= 380)
      ? Math.min(maxVW, Math.round(Number(opts.width)))
      : 0;
    const customHeight = (opts && Number.isFinite(Number(opts.height)) && Number(opts.height) >= 300)
      ? Math.min(maxVH, Math.round(Number(opts.height)))
      : 0;
    const initW = customWidth || Math.min(maxVW, wide ? 700 : 530);
    const minimized = !!(opts && opts.minimized);
    const host = document.createElement('div');
    host.className = 'oy-broker-hud';
    host.dataset.oyId = String(id);
    host.style.cssText = 'position:fixed;z-index:' + (++hudZ) + ';top:' + pos.top + 'px;left:' + pos.left + 'px;width:' + initW + 'px;' + (customHeight && !minimized ? 'height:' + customHeight + 'px;' : '') + 'max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);font-family:Tahoma,Vazirmatn,Segoe UI,sans-serif;direction:rtl;';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host{all:initial;font-family:Tahoma,Vazirmatn,Segoe UI,sans-serif;direction:rtl;color:#0f172a}
        *{box-sizing:border-box}
        .card{position:relative;display:flex;flex-direction:column;height:100%;max-height:calc(100vh - 16px);background:#fff;border:1px solid #cbd5e1;border-radius:11px;box-shadow:0 14px 38px rgba(15,23,42,.22);overflow:hidden;font-size:12px;color:#0f172a}
        .hdr{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;background:linear-gradient(135deg,#0f172a,#1e293b);color:#f8fafc;cursor:move;user-select:none}
        .hdr-r{display:flex;align-items:center;gap:6px;min-width:0;flex:1}
        .title{font-weight:700;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .badge{display:inline-flex;align-items:center;gap:4px;font-size:10px;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.12);color:#e2e8f0;white-space:nowrap;flex-shrink:0}
        .badge.live{background:rgba(16,185,129,.22);color:#a7f3d0}
        .badge.err{background:rgba(239,68,68,.25);color:#fecaca}
        .dot{width:6px;height:6px;border-radius:50%;background:#94a3b8}
        .badge.live .dot{background:#34d399;box-shadow:0 0 0 3px rgba(52,211,153,.25)}
        .badge.err .dot{background:#f87171}
        .btns{display:flex;align-items:center;gap:4px;flex-shrink:0}
        .ibtn{border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#f8fafc;border-radius:6px;padding:2px 7px;font:inherit;font-size:11px;cursor:pointer;line-height:1.35}
        .ibtn:hover{background:rgba(255,255,255,.18)}
        .body{flex:1 1 auto;min-height:0;padding:6px 9px 10px;display:flex;flex-direction:column;gap:5px;overflow-y:auto}
        .bar,.legend,.stats,.legs,.note{flex-shrink:0}
        .bar{display:flex;flex-direction:column;gap:4px;padding:5px 7px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:11px}
        .grp{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:5px 8px;width:100%}
        .grp-l{display:flex;flex-wrap:wrap;align-items:center;gap:5px 8px}
        .act-row{display:flex;flex-wrap:nowrap;align-items:center;gap:4px;width:100%;overflow-x:auto}
        label.ctl{display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:#1e293b;user-select:none}
        select.sel{font:inherit;font-size:11px;padding:2px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a}
        button.mini{font:inherit;font-size:10.5px;padding:3px 7px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;cursor:pointer;white-space:nowrap;flex-shrink:0}
        button.mini:hover:not(:disabled){background:#f1f5f9}
        button.mini:disabled{opacity:.5;cursor:not-allowed}
        button.fillbtn{font:inherit;font-size:10.5px;font-weight:600;padding:3px 7px;border:1px solid #1d4ed8;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer;white-space:nowrap;flex-shrink:0}
        button.fillbtn:hover:not(:disabled){background:#1d4ed8}
        button.fillbtn:disabled{opacity:.55;cursor:not-allowed}
        button.appbtn{font:inherit;font-size:10.5px;font-weight:600;padding:3px 7px;border:1px solid #0f766e;border-radius:6px;background:#0d9488;color:#fff;cursor:pointer;white-space:nowrap;flex-shrink:0}
        button.appbtn:hover:not(:disabled){background:#0f766e}
        button.appbtn:disabled{opacity:.55;cursor:not-allowed}
        button.ordbtn{font:inherit;font-size:10.5px;font-weight:600;padding:3px 7px;border:1px solid #6d28d9;border-radius:6px;background:#7c3aed;color:#fff;cursor:pointer;white-space:nowrap;flex-shrink:0}
        button.ordbtn:hover:not(:disabled){background:#6d28d9}
        button.ordbtn:disabled{opacity:.55;cursor:not-allowed}
        .starter{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px dashed #cbd5e1;border-radius:8px;background:#f8fafc;color:#334155;font-size:11px;line-height:1.6}
        .starter-btns{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
        .starter-add{display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding-top:6px;border-top:1px solid #e2e8f0}
        .starter-inp{font:inherit;font-size:11px;padding:4px 7px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;min-width:130px;flex:1}
        .starter-qty{font:inherit;font-size:11px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;width:62px;text-align:center}
        .starter-msg{font-size:10.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:4px 8px}
        .ord-note{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:5px 8px;border-radius:7px;font-size:10.5px;line-height:1.5;border:1px solid #fde68a;background:#fffbeb;color:#92400e;flex-shrink:0}
        .ord-note.ok{border-color:#a7f3d0;background:#ecfdf5;color:#065f46}
        .ord-note.err{border-color:#fecaca;background:#fef2f2;color:#991b1b}
        .ord-note button{border:none;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 3px;flex-shrink:0}
        .spot{color:#334155;font-weight:600;font-size:11px;white-space:nowrap}
        .spot b{color:#1d4ed8}
        .chart-wrap{position:relative;flex:1 1 auto;min-height:150px;display:flex;flex-direction:column;border:1px solid #e2e8f0;border-radius:8px;background:#fff;overflow:hidden}
        svg#oySvg{display:block;width:100%;height:auto;touch-action:none;user-select:none}
        .card.has-h svg#oySvg{flex:1 1 auto;height:100%}
        svg#oySvg text{font-family:Tahoma,Vazirmatn,sans-serif;font-size:10px;fill:#64748b}
        svg#oySvg line.ax{stroke:#e2e8f0;stroke-width:1}
        svg#oySvg line.zero{stroke:#64748b;stroke-width:1.2;stroke-dasharray:3 3}
        svg#oySvg line.ref{stroke:#2563eb;stroke-width:1.3;stroke-dasharray:4 3}
        svg#oySvg text.ref-lbl{fill:#1d4ed8;font-weight:700;font-size:10px}
        svg#oySvg path.gross{fill:none;stroke:#94a3b8;stroke-width:1.4;stroke-dasharray:4 3}
        svg#oySvg path.main{fill:none;stroke:#0f172a;stroke-width:2.1;stroke-linejoin:round}
        svg#oySvg circle.be{fill:#fff;stroke:#0f172a;stroke-width:2}
        svg#oySvg circle.now{fill:#2563eb;stroke:#fff;stroke-width:2}
        svg#oySvg circle.snap-on{stroke:#f59e0b;stroke-width:2.5}
        svg#oySvg line.cross{stroke:#475569;stroke-width:1;stroke-dasharray:3 3;pointer-events:none}
        svg#oySvg circle.dot{fill:#0f172a;stroke:#fff;stroke-width:2;pointer-events:none}
        .tip{position:absolute;z-index:10;min-width:185px;max-width:255px;padding:6px 9px;border-radius:8px;background:rgba(15,23,42,.95);color:#f8fafc;font-size:11px;line-height:1.5;pointer-events:none;box-shadow:0 8px 20px rgba(15,23,42,.28)}
        .tip .r{display:flex;justify-content:space-between;align-items:center;gap:10px}
        .tip .r span{color:#cbd5e1}
        .tip .snap-tag{color:#fcd34d;font-weight:700;margin-bottom:2px;font-size:10.5px}
        .tip .snap-tag.red{color:#93c5fd}
        .legend{display:flex;flex-wrap:wrap;gap:6px 10px;font-size:10px;color:#475569;padding:0 2px}
        .legend span{display:inline-flex;align-items:center;gap:4px}
        .lg-line{width:14px;height:0;border-top:2px solid #0f172a;display:inline-block}
        .lg-line.dash{border-top:1.5px dashed #94a3b8}
        .lg-line.ref{border-top:1.5px dashed #2563eb}
        .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
        .stat{background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:4px 7px}
        .stat .k{font-size:10px;color:#64748b;margin-bottom:1px}
        .stat .v{font-size:11.5px;font-weight:700;color:#0f172a}
        .stat .v.gain{color:#059669}
        .stat .v.loss{color:#dc2626}
        .stat .s{font-size:10px;color:#475569;margin-top:1px;line-height:1.3}
        .legs{border:1px solid #e2e8f0;border-radius:7px;overflow:hidden}
        .legs table{width:100%;border-collapse:collapse;font-size:10.5px}
        .legs th,.legs td{padding:3px 6px;border-bottom:1px solid #f1f5f9;text-align:right;white-space:nowrap}
        .legs th{background:#f8fafc;color:#475569;font-weight:600}
        .legs tr:last-child td{border-bottom:none}
        .legs tr.is-locked td{background:#fffbeb}
        .px-edit{display:inline-flex;align-items:center;gap:3px}
        .px-inp{width:68px;padding:2px 4px;border:1px solid #cbd5e1;border-radius:5px;font:inherit;font-size:10.5px;text-align:center;direction:ltr;background:#fff;color:#0f172a;outline:none}
        .px-inp:focus{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.15)}
        .legs tr.is-locked .px-inp{border-color:#f59e0b;background:#fefce8;font-weight:700;color:#92400e}
        .pin-btn{border:1px solid #cbd5e1;background:#f8fafc;color:#475569;border-radius:5px;padding:1px 4px;font-size:10px;line-height:1.25;cursor:pointer}
        .pin-btn:hover{background:#e2e8f0}
        .legs tr.is-locked .pin-btn{border-color:#f59e0b;background:#fef3c7;color:#b45309}
        .px-src{font-size:9.5px;color:#64748b;margin-top:1px}
        .legs tr.is-locked .px-src{color:#b45309;font-weight:600}
        .qty-edit{display:inline-flex;align-items:center;gap:4px}
        .qty-inp{width:54px;padding:2px 4px;border:1px solid #cbd5e1;border-radius:5px;font:inherit;font-size:10.5px;text-align:center;direction:ltr;background:#fff;color:#0f172a;outline:none}
        .qty-inp:focus{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.15)}
        .qty-inp.is-mod{border-color:#0d9488;background:#f0fdfa;font-weight:700;color:#0f766e}
        .s-buy{color:#059669;font-weight:700}
        .s-sell{color:#dc2626;font-weight:700}
        .diff{font-size:10px;color:#64748b}
        .diff.up{color:#dc2626}
        .diff.dn{color:#059669}
        .note{font-size:10px;color:#64748b;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
        .res-b{position:absolute;left:16px;right:16px;bottom:0;height:6px;cursor:ns-resize;z-index:20;touch-action:none}
        .res-r{position:absolute;top:36px;right:0;bottom:14px;width:6px;cursor:ew-resize;z-index:20;touch-action:none}
        .res-l{position:absolute;top:36px;left:0;bottom:14px;width:6px;cursor:ew-resize;z-index:20;touch-action:none}
        .res-bl{position:absolute;left:0;bottom:0;width:14px;height:14px;cursor:nesw-resize;z-index:22;touch-action:none}
        .res-br{position:absolute;right:0;bottom:0;width:14px;height:14px;cursor:nwse-resize;z-index:22;touch-action:none}
        .res-bl::after{content:'';position:absolute;left:3px;bottom:3px;width:8px;height:8px;border-left:2px solid #94a3b8;border-bottom:2px solid #94a3b8;border-bottom-left-radius:2px}
        .res-br::after{content:'';position:absolute;right:3px;bottom:3px;width:8px;height:8px;border-right:2px solid #94a3b8;border-bottom:2px solid #94a3b8;border-bottom-right-radius:2px}
        .card.is-min .res-b,.card.is-min .res-l,.card.is-min .res-r,.card.is-min .res-bl,.card.is-min .res-br{display:none}
        .hidden{display:none!important}
      </style>
      <div class="card${customHeight && !minimized ? ' has-h' : ''}${minimized ? ' is-min' : ''}" id="oyCard">
        <div class="hdr" id="oyHdr">
          <div class="hdr-r">
            <span class="title" id="oyTitle">نمودار زنده استراتژی</span>
            <span class="badge" id="oyBadge"><span class="dot"></span><span id="oyStatusTxt">آماده</span></span>
          </div>
          <div class="btns">
            <button type="button" class="ibtn" id="oyPause" title="توقف/شروع بروزرسانی زنده">⏸</button>
            <button type="button" class="ibtn" id="oyWide" title="تغییر عرض پنجره">⤢</button>
            <button type="button" class="ibtn" id="oyMin" title="جمع/باز کردن پنجره">—</button>
            <button type="button" class="ibtn" id="oyClose" title="بستن">×</button>
          </div>
        </div>
        <div class="body" id="oyBody">
          <div class="bar">
            <div class="grp">
              <div class="grp-l">
                <label class="ctl">منبع قیمت:
                  <select class="sel" id="oyPxMode">
                    <option value="queue">صف اول (خرید/فروش)</option>
                    <option value="last">آخرین معامله</option>
                  </select>
                </label>
                <label class="ctl" title="اعمال کارمزد ورود در نمودار و سود/زیان"><input type="checkbox" id="oyFeeEntry"> کارمزد ورود</label>
                <label class="ctl" title="اعمال کارمزد اعمال و مالیات نقل و انتقال در سررسید (یا کارمزد خروج در حالت آفست)"><input type="checkbox" id="oyFeeEx"> <span id="oyFeeExLbl">کارمزد اعمال</span></label>
              </div>
              <span class="spot" id="oySpot"></span>
            </div>
            <div class="act-row">
              <button type="button" class="mini" id="oyReset" title="دوبار کلیک روی نمودار هم برازش خودکار انجام می‌دهد">برازش</button>
              <button type="button" class="fillbtn" id="oyFillForm" title="پر کردن فیلدهای صفحه برآورد استراتژی و نام‌گذاری با ساق‌های همین پنجره">📋 پر کردن فرم</button>
              <button type="button" class="appbtn" id="oySendApp" title="پر کردن جدول و نمودار برنامه اختیار یار با قیمت‌های زنده همین پنجره">📈 ارسال به برنامه</button>
              <button type="button" class="ordbtn" id="oyOpenOrders" title="باز کردن پنجره‌های شناور جدید هر نماد در کارگزاری و پر کردن تعداد، قیمت و جهت (آماده زدن دکمه ثبت خرید/فروش توسط شما)">🛒 پنجره‌های سفارش</button>
            </div>
          </div>
          <div class="starter hidden" id="oyStarter">
            <div>هنوز استراتژی‌ای در این پنجره بارگذاری نشده است. می‌توانید استراتژی فرم برآورد کارگزاری را بخوانید، یک نماد اضافه کنید یا از برنامه اختیار یار ارسال نمایید:</div>
            <div class="starter-btns">
              <button type="button" class="fillbtn" id="oyStarterRead">📥 خواندن از فرم برآورد کارگزاری</button>
            </div>
            <div class="starter-add">
              <input type="text" class="starter-inp" id="oyAddSym" placeholder="نماد (مثلاً ضخود903 یا خودرو)">
              <select class="sel" id="oyAddSide">
                <option value="1">خرید</option>
                <option value="-1">فروش</option>
              </select>
              <input type="number" class="starter-qty" id="oyAddQty" min="1" value="1" title="تعداد">
              <button type="button" class="appbtn" id="oyAddLegBtn">+ نمایش در پنجره</button>
            </div>
            <div class="starter-msg hidden" id="oyStarterMsg"></div>
          </div>
          <div class="ord-note hidden" id="oyOrdNote"><span id="oyOrdNoteTxt"></span><button type="button" id="oyOrdNoteClose" title="بستن">×</button></div>
          <div class="chart-wrap" id="oyChartBox">
            <svg id="oySvg" viewBox="0 0 510 210"></svg>
            <div class="tip hidden" id="oyTip"></div>
          </div>
          <div class="legend" id="oyLegend">
            <span><i class="lg-line"></i><span id="oyLegMainTxt">سررسید</span></span>
            <span id="oyGrossLeg"><i class="lg-line dash"></i>بدون کارمزد</span>
            <span id="oyRefLeg"><i class="lg-line ref"></i><span id="oyLegRefTxt">قیمت فعلی پایه</span></span>
            <span id="oyLegMetaTxt">چپ: ریال · راست: درصد کل · هاور: کل و ماهانه</span>
          </div>
          <div class="stats" id="oyStats"></div>
          <div class="legs" id="oyLegsWrap">
            <table>
              <thead><tr><th>ساق</th><th id="oyLegsCol2">جهت / تعداد</th><th id="oyLegsCol3">قیمت زنده (فیکس)</th><th>صف خ/ف</th><th id="oyLegsCol5">ارسال</th></tr></thead>
              <tbody id="oyLegsBody"></tbody>
            </table>
          </div>
          <div class="note">
            <span id="oyHint">درگ روی نمودار: جابه‌جایی · چرخ ماوس/درگ محورها: زوم · گوشه پایین: تغییر اندازه</span>
            <span id="oyClock"></span>
          </div>
        </div>
        <div class="res-b" id="oyResB" title="تغییر ارتفاع پنجره"></div>
        <div class="res-l" id="oyResL" title="تغییر عرض پنجره"></div>
        <div class="res-r" id="oyResR" title="تغییر عرض پنجره"></div>
        <div class="res-bl" id="oyResBL" title="تغییر ابعاد پنجره"></div>
        <div class="res-br" id="oyResBR" title="تغییر ابعاد پنجره"></div>
      </div>
    `;

    const $s = (elId) => shadow.getElementById(elId);
    const hud = {
      id, host, shadow, $s,
      rawMeta: null,
      st: null,
      geom: null,
      lastSt: null,
      history: [],
      yView: null,
      drag: null,
      paused: !!(opts && opts.paused),
      minimized,
      wide,
      customWidth,
      customHeight,
      errStreak: 0,
      stockInstId: null,
      legInstIds: new Map(),
      lastClock: '',
      badgeLockUntil: 0
    };

    // Bring to front on interaction
    $s('oyCard').addEventListener('pointerdown', () => hudBringToFront(hud));

    // Drag panel by header
    let winDrag = null;
    $s('oyHdr').addEventListener('pointerdown', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      const rect = host.getBoundingClientRect();
      winDrag = { x0: ev.clientX, y0: ev.clientY, left: rect.left, top: rect.top };
      try { $s('oyHdr').setPointerCapture(ev.pointerId); } catch (e) {}
    });
    $s('oyHdr').addEventListener('pointermove', (ev) => {
      if (!winDrag) return;
      const dx = ev.clientX - winDrag.x0, dy = ev.clientY - winDrag.y0;
      const maxL = Math.max(8, window.innerWidth - 220), maxT = Math.max(8, window.innerHeight - 50);
      const nl = Math.max(8, Math.min(maxL, winDrag.left + dx));
      const nt = Math.max(8, Math.min(maxT, winDrag.top + dy));
      host.style.left = nl + 'px'; host.style.top = nt + 'px';
    });
    const endWinDrag = (ev) => {
      if (!winDrag) return;
      winDrag = null;
      try { $s('oyHdr').releasePointerCapture(ev.pointerId); } catch (e) {}
      hudSaveAll();
    };
    $s('oyHdr').addEventListener('pointerup', endWinDrag);
    $s('oyHdr').addEventListener('pointercancel', endWinDrag);

    // Controls
    $s('oyPause').addEventListener('click', () => {
      hud.paused = !hud.paused;
      $s('oyPause').textContent = hud.paused ? '▶' : '⏸';
      hudSetBadge(hud, hud.paused ? 'warn' : 'live', hud.paused ? 'متوقف' : (hud.lastClock || 'زنده'));
      hudSaveAll();
      if (!hud.paused) hudTickAll();
    });
    $s('oyWide').addEventListener('click', () => {
      hud.wide = !hud.wide;
      hud.customWidth = 0;
      host.style.width = (hud.wide ? 700 : 530) + 'px';
      $s('oyWide').textContent = hud.wide ? '⤡' : '⤢';
      hudRender(hud);
      hudSaveAll();
    });
    $s('oyMin').addEventListener('click', () => {
      hud.minimized = !hud.minimized;
      $s('oyBody').classList.toggle('hidden', hud.minimized);
      $s('oyCard').classList.toggle('is-min', hud.minimized);
      if (hud.minimized) {
        host.style.height = '';
        $s('oyCard').classList.remove('has-h');
      } else if (hud.customHeight > 0) {
        host.style.height = hud.customHeight + 'px';
        $s('oyCard').classList.add('has-h');
      }
      $s('oyMin').textContent = hud.minimized ? '▢' : '—';
      hudSaveAll();
      if (!hud.minimized) { hudRender(hud); hudTickAll(); }
    });
    $s('oyClose').addEventListener('click', () => {
      const idx = HUDS.indexOf(hud);
      if (idx >= 0) HUDS.splice(idx, 1);
      host.remove();
      if (!HUDS.length && hudPollTimer) { clearInterval(hudPollTimer); hudPollTimer = null; }
      hudSaveAll();
    });
    $s('oyPxMode').addEventListener('change', (e) => {
      if (!hud.st) return;
      hud.st.priceMode = e.target.value === 'last' ? 'last' : 'queue';
      hudApplyLiveQuotes(hud);
      hudRender(hud);
      hudSaveAll();
    });
    $s('oyFeeEntry').addEventListener('change', (e) => {
      if (!hud.st) return;
      hud.st.feeEntry = !!e.target.checked;
      hudRender(hud);
      hudSaveAll();
    });
    $s('oyFeeEx').addEventListener('change', (e) => {
      if (!hud.st) return;
      hud.st.feeEx = !!e.target.checked;
      hudRender(hud);
      hudSaveAll();
    });
    $s('oyReset').addEventListener('click', () => {
      if (!hud.st || !hud.st.legs.length) return;
      hud.st.pAuto = true;
      hud.yView = null;
      hudRender(hud);
    });
    $s('oyStarterRead').addEventListener('click', async () => {
      const btn = $s('oyStarterRead'), msgEl = $s('oyStarterMsg');
      msgEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'در حال خواندن…';
      try {
        const scraped = await scrapeStrategyFormMeta();
        if (scraped && scraped.legs && scraped.legs.length) {
          await hudReloadMetaInPlace(hud, scraped);
        } else {
          msgEl.textContent = isStrategy()
            ? 'در فرم برآورد استراتژی کارگزاری ساقی پیدا نشد؛ ابتدا ساق‌ها را در فرم انتخاب کنید یا از کادر بالا یک نماد وارد نمایید.'
            : 'در این صفحه فرم برآورد استراتژی باز نیست؛ می‌توانید نام نماد را در کادر بالا وارد کنید یا به صفحه برآورد بروید.';
          msgEl.classList.remove('hidden');
        }
      } catch (e) {
        msgEl.textContent = 'خطا در خواندن فرم برآورد کارگزاری.';
        msgEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '📥 خواندن از فرم برآورد کارگزاری';
      }
    });
    $s('oyAddLegBtn').addEventListener('click', async () => {
      const symInp = $s('oyAddSym'), sideSel = $s('oyAddSide'), qtyInp = $s('oyAddQty'), msgEl = $s('oyStarterMsg'), btn = $s('oyAddLegBtn');
      const sym = (symInp.value || '').trim();
      msgEl.classList.add('hidden');
      if (!sym) {
        msgEl.textContent = 'نام نماد را وارد کنید (مثلاً ضخود903 یا خودرو).';
        msgEl.classList.remove('hidden');
        symInp.focus();
        return;
      }
      const side = Number(sideSel.value) === -1 ? -1 : 1;
      const qty = Math.max(1, Math.round(Number(qtyInp.value) || 1));
      btn.disabled = true;
      btn.textContent = 'در حال جستجو…';
      try {
        const idbMap = await lookupIdbContracts([sym]);
        const resolved = await resolveSingleLegMeta(sym, side, qty, idbMap);
        if (!resolved) {
          msgEl.textContent = 'نماد «' + sym + '» در بازار اختیار یا سهم پیدا نشد.';
          msgEl.classList.remove('hidden');
          return;
        }
        await hudReloadMetaInPlace(hud, {
          title: (resolved.leg.side === 1 ? 'خرید ' : 'فروش ') + resolved.leg.symbol,
          stockName: resolved.stockName || '',
          size: resolved.size || 1000,
          ref: 0,
          feeEntry: hud.st ? !!hud.st.feeEntry : true,
          feeEx: hud.st ? !!hud.st.feeEx : true,
          exMode: 'all',
          legs: [resolved.leg]
        });
      } catch (e) {
        msgEl.textContent = 'خطا در شناسایی نماد.';
        msgEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '+ نمایش در پنجره';
      }
    });
    $s('oyAddSym').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); $s('oyAddLegBtn').click(); }
    });
    $s('oyFillForm').addEventListener('click', async () => {
      if (!hud.st || !hud.st.legs || !hud.st.legs.length) return;
      if (busy) {
        hud.badgeLockUntil = Date.now() + 2500;
        hudSetBadge(hud, 'err', 'کارگزاری مشغول است');
        return;
      }
      const btn = $s('oyFillForm');
      btn.disabled = true;
      btn.textContent = 'در حال پر کردن…';
      hud.badgeLockUntil = Date.now() + 15000;
      hudSetBadge(hud, 'warn', 'در حال پر کردن فرم…');
      try {
        const res = await fill({
          title: hud.st.title,
          legs: hud.st.legs.map((l) => ({
            symbol: l.symbol,
            side: l.side === 1 ? 'long' : 'short',
            quantity: l.qty
          })),
          _fromHud: true
        });
        hud.badgeLockUntil = Date.now() + 3000;
        if (res && res.ok) hudSetBadge(hud, 'live', 'فرم پر شد ✓');
        else hudSetBadge(hud, 'err', (res && res.message) ? res.message.slice(0, 32) : 'خطا در پر کردن فرم');
      } catch (e) {
        hud.badgeLockUntil = Date.now() + 3000;
        hudSetBadge(hud, 'err', 'خطا در پر کردن فرم');
      } finally {
        btn.disabled = false;
        btn.textContent = '📋 پر کردن فرم';
      }
    });

    $s('oySendApp').addEventListener('click', () => {
      if (!hud.st || !hud.st.legs || !hud.st.legs.length) return;
      const btn = $s('oySendApp');
      btn.disabled = true;
      btn.textContent = 'در حال ارسال…';
      const payload = {
        title: hud.st.title,
        stockName: hud.st.stockName,
        spotRef: Number.isFinite(hud.st.spotRef) && hud.st.spotRef > 0 ? Math.round(hud.st.spotRef) : (Number.isFinite(hud.st.sentRef) ? Math.round(hud.st.sentRef) : 0),
        size: hud.st.size,
        feeEntry: !!hud.st.feeEntry,
        feeEx: !!hud.st.feeEx,
        exMode: hud.st.exMode === 'itm' ? 'itm' : 'all',
        legs: hud.st.legs.map((l) => ({
          symbol: l.symbol,
          type: l.type,
          side: l.side,
          K: l.type === 'S' ? null : l.K,
          prem: hud.st.mode === 'offset'
            ? Math.round(l.sentPrem > 0 ? l.sentPrem : (l.livePrem || 0))
            : (Number.isFinite(l.livePrem) && l.livePrem > 0 ? Math.round(l.livePrem) : Math.round(l.sentPrem || 0)),
          qty: l.qty,
          days: l.type === 'S' ? null : l.days
        }))
      };
      try {
        chrome.runtime.sendMessage({ type: 'BROKER_LOAD_STRATEGY', payload }, (res) => {
          btn.disabled = false;
          btn.textContent = '📈 ارسال به برنامه';
          hud.badgeLockUntil = Date.now() + 3200;
          if (chrome.runtime.lastError || !res || !res.ok) {
            const msg = res && res.error === 'NO_APP_TAB' ? 'تب برنامه باز نیست' : 'خطا در ارسال به برنامه';
            hudSetBadge(hud, 'err', msg);
          } else {
            hudSetBadge(hud, 'live', 'در برنامه پر شد ✓');
          }
        });
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '📈 ارسال به برنامه';
        hud.badgeLockUntil = Date.now() + 3200;
        hudSetBadge(hud, 'err', 'خطا در ارسال به برنامه');
      }
    });

    const showOrdNote = (kind, txt) => {
      const box = $s('oyOrdNote'), sp = $s('oyOrdNoteTxt');
      if (!box || !sp) return;
      box.className = 'ord-note' + (kind === 'ok' ? ' ok' : (kind === 'err' ? ' err' : ''));
      sp.textContent = txt;
    };
    $s('oyOrdNoteClose').addEventListener('click', () => $s('oyOrdNote').classList.add('hidden'));

    $s('oyOpenOrders').addEventListener('click', async () => {
      if (!hud.st || !hud.st.legs || !hud.st.legs.length) return;
      if (busy) {
        hud.badgeLockUntil = Date.now() + 2500;
        hudSetBadge(hud, 'err', 'کارگزاری مشغول است');
        return;
      }
      const btn = $s('oyOpenOrders');
      btn.disabled = true;
      btn.textContent = 'در حال باز کردن…';
      $s('oyOrdNote').classList.add('hidden');
      hud.badgeLockUntil = Date.now() + 20000;
      hudSetBadge(hud, 'warn', 'در حال باز کردن سفارش‌ها…');
      const useLast = hud.st.priceMode === 'last';
      const isOff = hud.st.mode === 'offset';
      const legsReq = hud.st.legs.map((l) => {
        const qty = Math.max(1, Math.round(Number(l.qty) || 1));
        const live = Number.isFinite(l.livePrem) && l.livePrem > 0 ? Math.round(l.livePrem) : 0;
        const sent = Number(l.sentPrem) > 0 ? Math.round(Number(l.sentPrem)) : 0;
        const lastPx = Number(l.last) > 0 ? Math.round(Number(l.last)) : 0;
        const manual = l.locked && Number.isFinite(l.manualPrem) && l.manualPrem > 0 ? Math.round(l.manualPrem) : 0;
        const chosenPx = manual || (useLast ? (lastPx || live || sent) : (live || sent));
        return {
          symbol: l.symbol,
          assetType: l.type === 'S' ? 'S' : 'O',
          orderSide: isOff ? (l.side === 1 ? 'sell' : 'buy') : (l.side === 1 ? 'buy' : 'sell'),
          quantity: qty,
          price: chosenPx,
          priceLocked: (manual > 0 || useLast) && chosenPx > 0,
          preferExactTrigger: true
        };
      });
      try {
        const res = await openFloatingOrdersFromHud(legsReq);
        hud.badgeLockUntil = Date.now() + 4500;
        if (res && res.ok) {
          const miss = Array.isArray(res.missing) ? res.missing : [];
          const warn = Array.isArray(res.warnings) ? res.warnings : [];
          if (!miss.length && !warn.length) {
            hudSetBadge(hud, 'live', 'پنجره‌های سفارش باز شد ✓');
            showOrdNote('ok', 'پنجره شناور جدید برای ' + fa(res.opened) + ' نماد با جهت، تعداد و قیمت آماده شد. پس از بررسی، دکمه ثبت خرید/فروش را خودتان بزنید.');
          } else {
            hudSetBadge(hud, miss.length ? 'warn' : 'live', fa(res.opened) + ' از ' + fa(res.total) + ' نماد باز شد');
            const parts = [];
            if (miss.length) parts.push('نمادهای بازنشده: «' + miss.join('، ') + '» (در جدول‌های صفحه یا فرم برآورد پیدا نشدند؛ ابتدا «📋 پر کردن فرم» را بزنید یا تب دیده‌بان/زنجیره قراردادها را باز کرده و دوباره این دکمه را بزنید).');
            if (warn.length) parts.push(warn.join('؛ '));
            showOrdNote(miss.length ? 'warn' : 'ok', parts.join(' '));
          }
        } else {
          const miss = res && Array.isArray(res.missing) ? res.missing : [];
          hudSetBadge(hud, 'err', (res && res.error === 'LOGIN_REQUIRED') ? 'ابتدا وارد شوید' : 'نماد در صفحه پیدا نشد');
          showOrdNote('err', (res && res.message ? res.message : 'پنجره سفارش باز نشد') + (miss.length ? ' («' + miss.join('، ') + '»). ابتدا «📋 پر کردن فرم» را بزنید یا تب دیده‌بان/زنجیره قراردادها را باز بگذارید و دوباره این دکمه را بزنید.' : ''));
        }
      } catch (e) {
        hud.badgeLockUntil = Date.now() + 3500;
        hudSetBadge(hud, 'err', 'خطا در باز کردن سفارش‌ها');
        showOrdNote('err', 'خطا در باز کردن پنجره‌های سفارش کارگزاری.');
      } finally {
        btn.disabled = false;
        btn.textContent = '🛒 پنجره‌های سفارش';
      }
    });

    // Resize window via edges & bottom corners
    let resDrag = null;
    let resRaf = 0;
    const bindResizeHandle = (el, dirX, dirY) => {
      if (!el) return;
      el.addEventListener('pointerdown', (ev) => {
        if (ev.button > 0 || hud.minimized) return;
        ev.preventDefault();
        ev.stopPropagation();
        hudBringToFront(hud);
        const rect = host.getBoundingClientRect();
        resDrag = {
          el, dirX, dirY,
          x0: ev.clientX, y0: ev.clientY,
          left: rect.left, top: rect.top,
          width: rect.width, height: rect.height
        };
        try { el.setPointerCapture(ev.pointerId); } catch (e) {}
      });
      el.addEventListener('pointermove', (ev) => {
        if (!resDrag || resDrag.el !== el) return;
        const dx = ev.clientX - resDrag.x0;
        const dy = ev.clientY - resDrag.y0;
        const maxVW = Math.max(380, window.innerWidth - 16);
        const maxVH = Math.max(300, window.innerHeight - 16);
        if (resDrag.dirX === 1) {
          const nw = Math.max(380, Math.min(maxVW - Math.max(0, resDrag.left - 8), resDrag.width + dx));
          hud.customWidth = Math.round(nw);
          host.style.width = hud.customWidth + 'px';
          hud.wide = hud.customWidth >= 615;
          $s('oyWide').textContent = hud.wide ? '⤡' : '⤢';
        } else if (resDrag.dirX === -1) {
          const rightEdge = resDrag.left + resDrag.width;
          const minL = 8;
          const maxW = Math.min(maxVW, rightEdge - minL);
          const nw = Math.max(380, Math.min(maxW, resDrag.width - dx));
          const nl = Math.max(minL, rightEdge - nw);
          hud.customWidth = Math.round(nw);
          host.style.left = Math.round(nl) + 'px';
          host.style.width = hud.customWidth + 'px';
          hud.wide = hud.customWidth >= 615;
          $s('oyWide').textContent = hud.wide ? '⤡' : '⤢';
        }
        if (resDrag.dirY === 1) {
          const maxH = Math.min(maxVH, window.innerHeight - resDrag.top - 8);
          const nh = Math.max(300, Math.min(Math.max(300, maxH), resDrag.height + dy));
          hud.customHeight = Math.round(nh);
          host.style.height = hud.customHeight + 'px';
          $s('oyCard').classList.add('has-h');
        }
        if (!resRaf) {
          resRaf = requestAnimationFrame(() => {
            resRaf = 0;
            hudRender(hud);
          });
        }
      });
      const endRes = (ev) => {
        if (!resDrag || resDrag.el !== el) return;
        resDrag = null;
        try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
        if (resRaf) { cancelAnimationFrame(resRaf); resRaf = 0; }
        hudRender(hud);
        hudSaveAll();
      };
      el.addEventListener('pointerup', endRes);
      el.addEventListener('pointercancel', endRes);
    };
    bindResizeHandle($s('oyResB'), 0, 1);
    bindResizeHandle($s('oyResL'), -1, 0);
    bindResizeHandle($s('oyResR'), 1, 0);
    bindResizeHandle($s('oyResBL'), -1, 1);
    bindResizeHandle($s('oyResBR'), 1, 1);

    hudBindChartEvents(hud);
    HUDS.push(hud);
    return hud;
  }

  function hudSetBadge(hud, kind, text, force) {
    if (!hud || !hud.shadow) return;
    if (!force && hud.badgeLockUntil && Date.now() < hud.badgeLockUntil && kind === 'live') return;
    const b = hud.$s('oyBadge');
    b.className = 'badge' + (kind === 'live' ? ' live' : (kind === 'err' ? ' err' : ''));
    hud.$s('oyStatusTxt').textContent = text;
  }

  function hudZoneOf(hud, ev) {
    const g = hud.geom; if (!g) return '';
    const rect = hud.$s('oySvg').getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return '';
    const x = (ev.clientX - rect.left) * g.W / rect.width;
    const y = (ev.clientY - rect.top) * g.Ht / rect.height;
    const m = g.m;
    const inX = x >= m.l && x <= m.l + g.pw;
    const inY = y >= m.t && y <= m.t + g.ph;
    if (inX && inY) return 'plot';
    if (inY && (x < m.l || x > m.l + g.pw)) return 'yaxis';
    if (y > m.t + g.ph && x >= m.l - 4 && x <= m.l + g.pw + 4) return 'xaxis';
    return '';
  }

  function hudHideTip(hud) {
    const tip = hud.$s('oyTip');
    if (tip) tip.classList.add('hidden');
    const c = hud.shadow.getElementById('oyCross'), d = hud.shadow.getElementById('oyDotMain');
    if (c) c.setAttribute('visibility', 'hidden');
    if (d) d.setAttribute('visibility', 'hidden');
    if (hud.geom && hud.geom.snaps) {
      hud.geom.snaps.forEach((pt) => { pt.el.setAttribute('r', pt.baseR); pt.el.classList.remove('snap-on'); });
    }
  }

  function hudPcTip(st, S) {
    const rf = st.spotRef;
    if (!(Number.isFinite(rf) && rf > 0)) return '';
    const pc = (S - rf) / rf * 100;
    if (Math.abs(pc) < 0.05) return ' <bdi dir="ltr">(۰٪)</bdi>';
    const clr = pc > 0 ? '#34d399' : '#f87171';
    return ' <bdi dir="ltr" style="color:' + clr + '">(' + (pc > 0 ? '+' : '−') + fa(Math.abs(pc), 1) + '٪)</bdi>';
  }

  function hudFmtTime(ts) {
    try {
      const d = new Date(ts);
      const pad = (n) => String(n).padStart(2, '0');
      return fa(Number(pad(d.getHours()))) + ':' + String(d.getMinutes()).padStart(2, '0').replace(/\d/g, (c) => '۰۱۲۳۴۵۶۷۸۹'[c]) + ':' + String(d.getSeconds()).padStart(2, '0').replace(/\d/g, (c) => '۰۱۲۳۴۵۶۷۸۹'[c]);
    } catch (e) { return ''; }
  }

  function hudOnMove(hud, ev) {
    const g = hud.geom, st = hud.st, lastSt = hud.lastSt;
    if (!g || !st) return;
    const svg = hud.$s('oySvg'), rect = svg.getBoundingClientRect();
    const scaleX = g.W / rect.width, scaleY = g.Ht / rect.height;
    const px = (ev.clientX - rect.left) * scaleX, py = (ev.clientY - rect.top) * scaleY;

    if (g.mode === 'offset') {
      const pts = g.pts || [];
      if (!pts.length) return;
      let bestIdx = 0, bestDx = Infinity;
      pts.forEach((p, idx) => {
        const d = Math.abs(px - p.x);
        if (d < bestDx) { bestDx = d; bestIdx = idx; }
      });
      const pt = pts[bestIdx];
      svg.style.cursor = 'crosshair';
      const c = hud.shadow.getElementById('oyCross'), d = hud.shadow.getElementById('oyDotMain');
      if (c) { c.setAttribute('x1', pt.x); c.setAttribute('x2', pt.x); c.setAttribute('visibility', 'visible'); }
      if (d) { d.setAttribute('cx', pt.x); d.setAttribute('cy', pt.y); d.setAttribute('visibility', 'visible'); }

      const tip = hud.$s('oyTip');
      const showFee = st.feeEntry || st.feeEx;
      const clrV = pt.pnl >= 0 ? '#34d399' : '#f87171';
      let html = '';
      html += '<div class="r"><span>زمان</span><b>' + hudFmtTime(pt.t) + '</b></div>';
      html += '<div class="r"><span>سود/زیان خالص آفست</span><b style="color:' + clrV + '">' + money(pt.pnl) + '</b></div>';
      if (lastSt && Number.isFinite(lastSt.base)) {
        html += '<div class="r"><span>درصد مبنا</span><b>' + pctStr(pt.pnl / lastSt.base * 100, 2) + '</b></div>';
      }
      if (showFee) {
        html += '<div class="r"><span>بدون کارمزد</span><b>' + money(pt.gross) + '</b></div>';
        html += '<div class="r"><span>کل کارمزدها</span><b>' + money(-pt.fees) + '</b></div>';
      }
      tip.innerHTML = html;
      tip.classList.remove('hidden');
      const box = hud.$s('oyChartBox').getBoundingClientRect();
      const tw = tip.offsetWidth || 190, th = tip.offsetHeight || 85;
      let left = (ev.clientX - box.left) + 12;
      if (left + tw > box.width - 4) left = (ev.clientX - box.left) - tw - 12;
      let top = (ev.clientY - box.top) - Math.round(th * 0.65);
      top = Math.max(4, Math.min(Math.max(4, box.height - th - 4), top));
      tip.style.left = Math.max(4, left) + 'px';
      tip.style.top = top + 'px';
      return;
    }

    let S = g.lo + (px - g.m.l) / g.pw * (g.hi - g.lo);
    S = Math.max(g.lo, Math.min(g.hi, S));

    if (g.snaps) g.snaps.forEach((pt) => { pt.el.setAttribute('r', pt.baseR); pt.el.classList.remove('snap-on'); });
    let snapped = null, bestScore = Infinity;
    if (g.snaps && g.snaps.length) {
      g.snaps.forEach((pt) => {
        const dx = Math.abs(px - pt.cx), dy = Math.abs(py - pt.cy), d2 = Math.hypot(dx, dy);
        if (d2 <= 10 || dx <= 3.5) {
          const sc = d2 <= 10 ? d2 : 10 + dx;
          if (sc < bestScore) { bestScore = sc; snapped = pt; }
        }
      });
    }
    let snapText = '', snapBlue = false;
    if (snapped) {
      S = snapped.S;
      g.snaps.forEach((pt) => {
        if (Math.abs(pt.cx - snapped.cx) < 1.5 || Math.abs(pt.S - snapped.S) <= (g.hi - g.lo) * 1e-4) {
          pt.el.setAttribute('r', pt.hoverR);
          pt.el.classList.add('snap-on');
          if (pt.kind === 'now') snapBlue = true;
        }
      });
      snapText = snapped.label;
    }
    svg.style.cursor = snapped ? 'pointer' : 'grab';

    const v = hudPnl(st, S, st.feeEntry, st.feeEx);
    const v0 = hudPnl(st, S, false, false);
    const x = g.X(S);
    const c = hud.shadow.getElementById('oyCross'), d = hud.shadow.getElementById('oyDotMain');
    if (c) { c.setAttribute('x1', x); c.setAttribute('x2', x); c.setAttribute('visibility', 'visible'); }
    if (d) {
      if (snapped) d.setAttribute('visibility', 'hidden');
      else { d.setAttribute('cx', x); d.setAttribute('cy', g.Y(v)); d.setAttribute('visibility', 'visible'); }
    }

    const tip = hud.$s('oyTip');
    const showFee = st.feeEntry || st.feeEx;
    const clrV = v >= 0 ? '#34d399' : '#f87171';
    let html = '';
    if (snapText) html += '<div class="snap-tag' + (snapBlue ? ' red' : '') + '">● ' + escHtml(snapText) + '</div>';
    html += '<div class="r"><span>قیمت پایه</span><b>' + fa(Math.round(S)) + hudPcTip(st, S) + '</b></div>';
    html += '<div class="r"><span>سود و زیان سررسید</span><b style="color:' + clrV + '">' + money(v) + '</b></div>';
    if (lastSt && Number.isFinite(lastSt.base)) {
      const pTot = v / lastSt.base * 100;
      html += '<div class="r"><span>درصد سود/زیان</span><b>' + pctStr(pTot, 2) + '</b></div>';
      if (Number.isFinite(lastSt.days) && lastSt.days > 0) {
        html += '<div class="r"><span>درصد ماهانه</span><b>' + pctStr(pTot / lastSt.days * 30, 2) + '</b></div>';
      }
    }
    if (showFee) {
      html += '<div class="r"><span>بدون کارمزد</span><b>' + money(v0) + '</b></div>';
      html += '<div class="r"><span>کارمزدها</span><b>' + money(v - v0) + '</b></div>';
    }
    tip.innerHTML = html;
    tip.classList.remove('hidden');
    const box = hud.$s('oyChartBox').getBoundingClientRect();
    const tw = tip.offsetWidth || 190, th = tip.offsetHeight || 95;
    let left = (ev.clientX - box.left) + 12;
    if (left + tw > box.width - 4) left = (ev.clientX - box.left) - tw - 12;
    let top = (ev.clientY - box.top) - Math.round(th * 0.65);
    top = Math.max(4, Math.min(Math.max(4, box.height - th - 4), top));
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = top + 'px';
  }

  function hudSetX(st, a, b) {
    let w = Math.min(1100, Math.max(2, b - a));
    if (a < -100) a = -100;
    if (a + w > 1000) a = 1000 - w;
    if (a < -100) { a = -100; w = 1100; }
    st.pLo = Math.round(a * 10) / 10;
    st.pHi = Math.round((a + w) * 10) / 10;
    st.pAuto = false;
  }

  function hudBindChartEvents(hud) {
    const svg = hud.$s('oySvg');
    svg.addEventListener('mousedown', (ev) => ev.preventDefault());
    svg.addEventListener('pointerdown', (ev) => {
      if (ev.button > 0 || !hud.geom || !hud.st) return;
      const z = hudZoneOf(hud, ev); if (!z) return;
      if (z === 'plot') hudOnMove(hud, ev);
      if (hud.st.mode === 'offset' && z === 'xaxis') return;
      const v = hud.yView ? hud.yView.slice() : [hud.geom.yMin, hud.geom.yMax];
      hud.drag = { z, x0: ev.clientX, y0: ev.clientY, lo: hud.st.pLo, hi: hud.st.pHi, v, W: hud.geom.W, Ht: hud.geom.Ht, pw: hud.geom.pw, ph: hud.geom.ph, moved: false };
      try { svg.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    svg.addEventListener('pointermove', (ev) => {
      if (!hud.geom || !hud.st) return;
      const isOff = hud.st.mode === 'offset';
      if (!hud.drag) {
        const z = hudZoneOf(hud, ev);
        svg.style.cursor = isOff
          ? (z === 'plot' ? 'crosshair' : z === 'yaxis' ? 'ns-resize' : '')
          : (z === 'plot' ? 'grab' : z === 'yaxis' ? 'ns-resize' : z === 'xaxis' ? 'ew-resize' : '');
        if (z === 'plot') hudOnMove(hud, ev); else hudHideTip(hud);
        return;
      }
      const rect = svg.getBoundingClientRect(), sx = hud.drag.W / rect.width, sy = hud.drag.Ht / rect.height;
      const dx = (ev.clientX - hud.drag.x0) * sx, dy = (ev.clientY - hud.drag.y0) * sy;
      if (!hud.drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      hud.drag.moved = true;
      hudHideTip(hud);
      const span = hud.drag.hi - hud.drag.lo, vs = hud.drag.v[1] - hud.drag.v[0];
      if (hud.drag.z === 'plot') {
        svg.style.cursor = 'grabbing';
        if (!isOff) {
          const d = -dx / hud.drag.pw * span;
          hudSetX(hud.st, hud.drag.lo + d, hud.drag.hi + d);
        }
        const dv = dy / hud.drag.ph * vs;
        hud.yView = [hud.drag.v[0] + dv, hud.drag.v[1] + dv];
      } else if (hud.drag.z === 'yaxis') {
        const c = (hud.drag.v[0] + hud.drag.v[1]) / 2, h = Math.max(0.5, vs / 2 * Math.exp(dy / 180));
        hud.yView = [c - h, c + h];
      } else if (!isOff) {
        const mid = (hud.drag.lo + hud.drag.hi) / 2, w = span * Math.exp(-dx / 180);
        hudSetX(hud.st, mid - w / 2, mid + w / 2);
      }
      hudRender(hud);
    });
    const endDrag = (ev) => {
      if (!hud.drag) return;
      const moved = hud.drag.moved;
      hud.drag = null;
      try { svg.releasePointerCapture(ev.pointerId); } catch (e) {}
      svg.style.cursor = '';
      if (moved) hudRender(hud);
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', () => { if (!hud.drag) hudHideTip(hud); });
    svg.addEventListener('dblclick', () => {
      if (!hud.st) return;
      hud.st.pAuto = true;
      hud.yView = null;
      hudRender(hud);
    });
    svg.addEventListener('wheel', (ev) => {
      if (!hud.geom || !hud.st) return;
      const z = hudZoneOf(hud, ev);
      if (!z) return;
      if (hud.st.mode === 'offset' && z !== 'yaxis') return;
      ev.preventDefault();
      const k = ev.deltaY < 0 ? 0.85 : 1 / 0.85;
      if (z === 'yaxis') {
        const v = hud.yView ? hud.yView.slice() : [hud.geom.yMin, hud.geom.yMax];
        const c = (v[0] + v[1]) / 2, h = (v[1] - v[0]) / 2 * k;
        if (h >= 0.5) { hud.yView = [c - h, c + h]; hudRender(hud); }
        return;
      }
      const rect = svg.getBoundingClientRect(), px = (ev.clientX - rect.left) * hud.geom.W / rect.width;
      let fr = (px - hud.geom.m.l) / hud.geom.pw;
      if (fr < 0 || fr > 1) fr = 0.5;
      const p0 = hud.st.pLo + fr * (hud.st.pHi - hud.st.pLo);
      const a = p0 - (p0 - hud.st.pLo) * k, b = p0 + (hud.st.pHi - p0) * k;
      if (b - a >= 2) { hudSetX(hud.st, a, b); hudRender(hud); }
    }, { passive: false });
  }

  function hudRenderOffsetChart(hud, offObj) {
    const st = hud.st;
    const svg = hud.$s('oySvg');
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const box = hud.$s('oyChartBox');
    const cw = box.clientWidth || hud.customWidth || (hud.wide ? 680 : 510);
    const W = Math.max(340, Math.round(cw));
    const ch = box.clientHeight || 0;
    const Ht = (hud.customHeight > 0 && ch > 120)
      ? Math.max(150, Math.min(720, Math.round(ch)))
      : Math.max(170, Math.min(240, Math.round(W * 0.36)));
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + Ht);

    const hist = (hud.history && hud.history.length)
      ? hud.history
      : [{ t: Date.now(), pnl: offObj.totalNet, gross: offObj.totalGross, fees: offObj.feesTotal }];
    const showFee = st.feeEntry || st.feeEx;
    hud.$s('oyGrossLeg').classList.toggle('hidden', !showFee);

    let yMin = 0, yMax = 0;
    hist.forEach((p) => {
      yMin = Math.min(yMin, p.pnl, showFee ? p.gross : p.pnl);
      yMax = Math.max(yMax, p.pnl, showFee ? p.gross : p.pnl);
    });
    if (yMax === yMin) {
      const pad = Math.max(100000, Math.abs(yMax) * 0.2);
      yMax += pad; yMin -= pad;
    } else {
      const yp = (yMax - yMin) * 0.14;
      yMin -= yp; yMax += yp;
    }
    if (hud.yView) { yMin = hud.yView[0]; yMax = hud.yView[1]; }

    const m = { l: 58, r: Number.isFinite(offObj.base) ? 66 : 16, t: 13, b: 26 };
    const ph = Ht - m.t - m.b;
    const yTicks = hudNiceTicks(yMin, yMax, Math.max(4, Math.round(ph / 46)));
    let maxLen = 1;
    yTicks.forEach((t) => { maxLen = Math.max(maxLen, money(t).length); });
    m.l = Math.max(46, Math.round(14 + maxLen * 6.8));
    const pw = W - m.l - m.r;
    const Y = (v) => m.t + (yMax - v) / (yMax - yMin) * ph;
    const t0 = hist[0].t, t1 = hist[hist.length - 1].t;
    const spanT = Math.max(1, t1 - t0);
    const pts = hist.map((p, idx) => {
      const x = hist.length === 1
        ? (m.l + pw)
        : (t1 > t0 ? (m.l + (p.t - t0) / spanT * pw) : (m.l + idx / (hist.length - 1) * pw));
      return { t: p.t, pnl: p.pnl, gross: p.gross, fees: p.fees, x, y: Y(p.pnl), yg: Y(p.gross) };
    });
    hud.geom = { mode: 'offset', m, pw, ph, W, Ht, Y, yMin, yMax, pts, snaps: [] };

    const y0c = Math.min(Math.max(Y(0), m.t), m.t + ph);
    const pfx = 'oy' + hud.id + '_off_';
    const defs = hudSvgEl('defs', {}, svg);
    const cp = hudSvgEl('clipPath', { id: pfx + 'Pos' }, defs);
    hudSvgEl('rect', { x: m.l, y: m.t, width: pw, height: Math.max(0, y0c - m.t) }, cp);
    const cn = hudSvgEl('clipPath', { id: pfx + 'Neg' }, defs);
    hudSvgEl('rect', { x: m.l, y: y0c, width: pw, height: Math.max(0, m.t + ph - y0c) }, cn);
    const cb = hudSvgEl('clipPath', { id: pfx + 'Box' }, defs);
    hudSvgEl('rect', { x: m.l, y: m.t, width: pw, height: ph }, cb);

    yTicks.forEach((t) => {
      hudSvgEl('line', { x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t), class: t === 0 ? 'zero' : 'ax' }, svg);
      const tx = hudSvgEl('text', { x: m.l - 6, y: Y(t) + 3.5, 'text-anchor': 'end' }, svg);
      tx.textContent = money(t);
      if (Number.isFinite(offObj.base)) {
        const rt = hudSvgEl('text', { x: m.l + pw + 6, y: Y(t) + 3.5, 'text-anchor': 'start' }, svg);
        rt.textContent = pctStr(t / offObj.base * 100, 2);
      }
    });

    const xTicks = hist.length === 1
      ? [pts[0]]
      : (hist.length <= 4 ? pts : [pts[0], pts[Math.floor((pts.length - 1) / 2)], pts[pts.length - 1]]);
    xTicks.forEach((p, idx) => {
      hudSvgEl('line', { x1: p.x, x2: p.x, y1: m.t, y2: m.t + ph, class: 'ax' }, svg);
      const anchor = (hist.length > 1 && idx === xTicks.length - 1) ? 'end' : (hist.length > 1 && idx === 0 ? 'start' : 'middle');
      const tx = hudSvgEl('text', { x: p.x, y: Ht - 8, 'text-anchor': anchor }, svg);
      tx.textContent = hudFmtTime(p.t);
    });

    const drawPts = pts.length === 1 ? [{ x: m.l, y: pts[0].y, yg: pts[0].yg }, pts[0]] : pts;
    const line = drawPts.map((p, k) => (k ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
    const area = line + ' L' + drawPts[drawPts.length - 1].x.toFixed(1) + ' ' + Y(0).toFixed(1) + ' L' + drawPts[0].x.toFixed(1) + ' ' + Y(0).toFixed(1) + ' Z';
    hudSvgEl('path', { d: area, fill: 'rgba(16,185,129,.16)', 'clip-path': 'url(#' + pfx + 'Pos)' }, svg);
    hudSvgEl('path', { d: area, fill: 'rgba(239,68,68,.15)', 'clip-path': 'url(#' + pfx + 'Neg)' }, svg);

    if (showFee) {
      const gLine = drawPts.map((p, k) => (k ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.yg.toFixed(1)).join(' ');
      hudSvgEl('path', { d: gLine, class: 'gross', 'clip-path': 'url(#' + pfx + 'Box)' }, svg);
    }

    hudSvgEl('path', { d: line, class: 'main', 'clip-path': 'url(#' + pfx + 'Box)' }, svg);
    const lastPt = pts[pts.length - 1];
    if (lastPt.y >= m.t && lastPt.y <= m.t + ph) {
      hudSvgEl('circle', { cx: lastPt.x, cy: lastPt.y, r: 5.5, class: 'now' }, svg);
    }

    hudSvgEl('line', { id: 'oyCross', x1: 0, x2: 0, y1: m.t, y2: m.t + ph, class: 'cross', visibility: 'hidden' }, svg);
    hudSvgEl('circle', { id: 'oyDotMain', r: 4.5, class: 'dot', visibility: 'hidden' }, svg);
  }

  function hudRenderLegsTable(hud, isOff, offObj) {
    const st = hud.st;
    const tbody = hud.$s('oyLegsBody');
    const col2 = hud.$s('oyLegsCol2'), col3 = hud.$s('oyLegsCol3'), col5 = hud.$s('oyLegsCol5');
    if (col2) col2.textContent = isOff ? 'موقعیت / تعداد' : 'جهت / تعداد';
    if (col3) col3.textContent = isOff ? 'قیمت آفست (فیکس)' : 'قیمت زنده (فیکس)';
    if (col5) col5.textContent = isOff ? 'ورود / سود آفست' : 'ارسال';

    const sig = (isOff ? 'O:' : 'P:') + st.legs.map((l) => l.symbol + '|' + l.side).join(',');
    if (tbody.dataset.sig !== sig) {
      tbody.textContent = '';
      tbody.dataset.sig = sig;
      st.legs.forEach((l, idx) => {
        const tr = document.createElement('tr');
        const tdSym = document.createElement('td'); tdSym.textContent = l.symbol;
        const tdSide = document.createElement('td');
        const qWrap = document.createElement('div'); qWrap.className = 'qty-edit';
        const spSide = document.createElement('span');
        spSide.className = l.side === 1 ? 's-buy' : 's-sell';
        spSide.textContent = (l.side === 1 ? 'خرید' : 'فروش') + ' ×';
        const qInp = document.createElement('input');
        qInp.type = 'text';
        qInp.inputMode = 'numeric';
        qInp.className = 'qty-inp';
        qInp.title = 'تعداد ساق را تغییر دهید (Enter ثبت · Esc بازگشت به مقدار اولیه)';
        qInp.value = String(Math.max(1, Math.round(Number(l.qty) || 1)));
        qWrap.appendChild(spSide);
        qWrap.appendChild(qInp);
        tdSide.appendChild(qWrap);

        qInp.addEventListener('input', () => {
          const v = hudParseNum(qInp.value);
          if (Number.isFinite(v) && v >= 1) {
            l.qty = Math.round(v);
            qInp.classList.toggle('is-mod', Number.isFinite(l.origQty) && l.origQty > 0 && l.qty !== l.origQty);
            hudSaveAll();
            hudRender(hud);
          }
        });
        qInp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            qInp.blur();
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            l.qty = Math.max(1, Math.round(Number(l.origQty) || 1));
            qInp.value = String(l.qty);
            qInp.blur();
            hudRender(hud);
            hudSaveAll();
          }
        });
        qInp.addEventListener('blur', () => {
          const v = hudParseNum(qInp.value);
          l.qty = (Number.isFinite(v) && v >= 1) ? Math.round(v) : Math.max(1, Math.round(Number(l.origQty) || 1));
          qInp.value = String(l.qty);
          hudRender(hud);
          hudSaveAll();
        });

        const tdPx = document.createElement('td');
        const wrap = document.createElement('div'); wrap.className = 'px-edit';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.className = 'px-inp';
        inp.title = 'قیمت دلخواه ساق را وارد کنید تا فیکس شود (یا قفل را بزنید)';
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'pin-btn';
        pin.title = 'فیکس/آزاد کردن قیمت این ساق';
        const src = document.createElement('div');
        src.className = 'px-src';
        wrap.appendChild(inp);
        wrap.appendChild(pin);
        tdPx.appendChild(wrap);
        tdPx.appendChild(src);

        const tdQ = document.createElement('td');
        const tdSent = document.createElement('td');

        inp.addEventListener('input', () => {
          const v = hudParseNum(inp.value);
          if (Number.isFinite(v) && v > 0) {
            l.locked = true;
            l.manualPrem = v;
            l.livePrem = v;
            l.pxTag = 'فیکس';
            hudSaveAll();
            hudRender(hud);
          }
        });
        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            inp.blur();
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            l.locked = false;
            l.manualPrem = 0;
            hudApplyLiveQuotes(hud);
            inp.value = String(Math.round(Number.isFinite(l.livePrem) ? l.livePrem : (l.sentPrem || 0)));
            inp.blur();
            hudRender(hud);
            hudSaveAll();
          }
        });
        inp.addEventListener('blur', () => {
          const v = hudParseNum(inp.value);
          if (Number.isFinite(v) && v > 0) {
            l.locked = true;
            l.manualPrem = Math.round(v);
            l.livePrem = l.manualPrem;
            l.pxTag = 'فیکس';
            inp.value = String(l.manualPrem);
          } else {
            l.locked = false;
            l.manualPrem = 0;
            hudApplyLiveQuotes(hud);
            inp.value = String(Math.round(Number.isFinite(l.livePrem) ? l.livePrem : (l.sentPrem || 0)));
          }
          hudRender(hud);
          hudSaveAll();
        });
        pin.addEventListener('click', () => {
          if (l.locked) {
            l.locked = false;
            l.manualPrem = 0;
            hudApplyLiveQuotes(hud);
            inp.value = String(Math.round(Number.isFinite(l.livePrem) ? l.livePrem : (l.sentPrem || 0)));
          } else {
            const v = hudParseNum(inp.value);
            const baseV = (Number.isFinite(v) && v > 0)
              ? v
              : (Number.isFinite(l.livePrem) && l.livePrem > 0 ? l.livePrem : l.sentPrem);
            if (Number.isFinite(baseV) && baseV > 0) {
              l.locked = true;
              l.manualPrem = Math.round(baseV);
              l.livePrem = l.manualPrem;
              l.pxTag = 'فیکس';
              inp.value = String(l.manualPrem);
            }
          }
          hudRender(hud);
          hudSaveAll();
        });

        tr.appendChild(tdSym); tr.appendChild(tdSide); tr.appendChild(tdPx); tr.appendChild(tdQ); tr.appendChild(tdSent);
        tbody.appendChild(tr);
      });
    }

    const rows = tbody.children;
    const focused = hud.shadow.activeElement || document.activeElement;
    st.legs.forEach((l, idx) => {
      const tr = rows[idx];
      if (!tr) return;
      tr.classList.toggle('is-locked', !!l.locked);
      const tdSide = tr.children[1], tdPx = tr.children[2], tdQ = tr.children[3], tdSent = tr.children[4];
      const qInp = tdSide.querySelector('.qty-inp');
      if (qInp) {
        const curQty = Math.max(1, Math.round(Number(l.qty) || 1));
        if (focused !== qInp) {
          const nextQ = String(curQty);
          if (qInp.value !== nextQ) qInp.value = nextQ;
        }
        qInp.classList.toggle('is-mod', Number.isFinite(l.origQty) && l.origQty > 0 && curQty !== l.origQty);
      }
      const inp = tdPx.querySelector('.px-inp');
      const pin = tdPx.querySelector('.pin-btn');
      const src = tdPx.querySelector('.px-src');
      const live = Number.isFinite(l.livePrem) ? l.livePrem : (l.sentPrem || 0);
      if (inp && !l.locked && focused !== inp) {
        const nextVal = live > 0 ? String(Math.round(live)) : '';
        if (inp.value !== nextVal) inp.value = nextVal;
      } else if (inp && l.locked && focused !== inp && !inp.value) {
        inp.value = String(Math.round(l.manualPrem || live || 0));
      }
      if (pin) pin.textContent = l.locked ? '🔒' : '🔓';
      if (src) src.textContent = l.locked ? 'فیکس (دستی)' : (l.pxTag || '—');

      tdQ.textContent = (l.bid > 0 ? fa(l.bid) : '—') + ' / ' + (l.ask > 0 ? fa(l.ask) : '—');

      if (isOff && offObj && offObj.legRes && offObj.legRes[idx]) {
        const lr = offObj.legRes[idx];
        const entTxt = fa(Math.round(l.sentPrem || 0));
        if (lr.ok) {
          tdSent.textContent = entTxt + ' (' + money(lr.net) + ')';
          tdSent.className = 'diff ' + (lr.net > 0 ? 'dn' : (lr.net < 0 ? 'up' : ''));
        } else {
          tdSent.textContent = entTxt + ' (—)';
          tdSent.className = 'diff';
        }
      } else {
        const diff = live - (l.sentPrem || 0);
        tdSent.textContent = fa(Math.round(l.sentPrem || 0)) + (l.sentPrem > 0 && diff !== 0 ? ' (' + (diff > 0 ? '+' : '−') + fa(Math.abs(Math.round(diff))) + ')' : '');
        if (l.sentPrem > 0 && diff !== 0) {
          const unfavorable = (l.side === 1 && diff > 0) || (l.side === -1 && diff < 0);
          tdSent.className = 'diff ' + (unfavorable ? 'up' : 'dn');
        } else {
          tdSent.className = 'diff';
        }
      }
    });
  }

  function hudRender(hud) {
    if (!hud || !hud.st || hud.minimized) return;
    const st = hud.st;
    const empty = !Array.isArray(st.legs) || !st.legs.length;
    hud.$s('oyStarter').classList.toggle('hidden', !empty);
    hud.$s('oyChartBox').classList.toggle('hidden', empty);
    hud.$s('oyLegend').classList.toggle('hidden', empty);
    hud.$s('oyStats').classList.toggle('hidden', empty);
    hud.$s('oyLegsWrap').classList.toggle('hidden', empty);
    hud.$s('oyReset').disabled = empty;
    hud.$s('oyFillForm').disabled = empty;
    hud.$s('oySendApp').disabled = empty;
    hud.$s('oyOpenOrders').disabled = empty;
    if (empty) {
      const spotBox = hud.$s('oySpot');
      if (spotBox) spotBox.textContent = 'پایه: —';
      hud.$s('oyClock').textContent = '';
      hudSetBadge(hud, 'warn', 'آماده', true);
      return;
    }

    const isOff = st.mode === 'offset';
    const feeExLbl = hud.$s('oyFeeExLbl');
    if (feeExLbl) feeExLbl.textContent = isOff ? 'کارمزد خروج' : 'کارمزد اعمال';
    const legMain = hud.$s('oyLegMainTxt'), legRef = hud.$s('oyLegRefTxt'), legMeta = hud.$s('oyLegMetaTxt'), refLeg = hud.$s('oyRefLeg'), hintEl = hud.$s('oyHint');
    if (legMain) legMain.textContent = isOff ? 'سود/زیان خالص آفست' : 'سررسید';
    if (refLeg) refLeg.classList.toggle('hidden', isOff);
    if (legRef) legRef.textContent = 'قیمت فعلی پایه';
    if (legMeta) legMeta.textContent = isOff ? 'چپ: ریال · راست: درصد مبنا · هاور: جزئیات لحظه' : 'چپ: ریال · راست: درصد کل · هاور: کل و ماهانه';
    if (hintEl) hintEl.textContent = isOff
      ? 'تغییر قیمت هر ساق را وارد و فیکس کنید تا تاثیر آن را روی سود/زیان لحظه‌ای ببینید'
      : 'درگ روی نمودار: جابه‌جایی · چرخ ماوس/درگ محورها: زوم · قیمت ساق قابل ویرایش و فیکس است';

    // Spot label
    const spotBox = hud.$s('oySpot');
    spotBox.textContent = '';
    const spotLbl = document.createTextNode((st.stockName ? st.stockName + ': ' : 'پایه: '));
    const spotBold = document.createElement('b');
    spotBold.textContent = Number.isFinite(st.spotRef) && st.spotRef > 0 ? fa(Math.round(st.spotRef)) + ' ریال' : '—';
    spotBox.appendChild(spotLbl);
    spotBox.appendChild(spotBold);

    if (isOff) {
      const offObj = hudCalcOffset(st);
      hud.lastSt = offObj;
      hudRecordOffsetSample(hud, offObj);
      hudRenderOffsetChart(hud, offObj);

      const pctSub = Number.isFinite(offObj.base)
        ? (pctStr(offObj.totalNet / offObj.base * 100, 2) + (Number.isFinite(offObj.days) && offObj.days > 0 ? ' · ماهانه ' + pctStr((offObj.totalNet / offObj.base * 100) / offObj.days * 30, 2) : ''))
        : '';
      const lockedCnt = st.legs.filter((l) => l.locked).length;
      const tiles = [
        {
          k: 'سود/زیان لحظه‌ای آفست',
          v: money(offObj.totalNet),
          cls: offObj.totalNet > 0 ? 'gain' : (offObj.totalNet < 0 ? 'loss' : ''),
          sub: pctSub || (offObj.realized ? 'شامل بسته‌شده: ' + money(offObj.realized) : '')
        },
        {
          k: 'جریان نقدی آفست',
          v: money(offObj.offCash),
          cls: offObj.offCash > 0 ? 'gain' : (offObj.offCash < 0 ? 'loss' : ''),
          sub: (offObj.realized ? 'بسته‌شده: ' + money(offObj.realized) : ('ناخالص: ' + money(offObj.totalGross)))
        },
        {
          k: 'کارمزدها / وضعیت',
          v: (st.feeEntry || st.feeEx) ? money(-offObj.feesTotal) : 'بدون کارمزد',
          cls: '',
          sub: 'ورود ' + money(-offObj.feRem) + ' · خروج ' + money(-offObj.fxRem) + (lockedCnt ? ' · ' + fa(lockedCnt) + ' فیکس' : '')
        }
      ];
      const statsEl = hud.$s('oyStats');
      statsEl.textContent = '';
      tiles.forEach((t) => {
        const box = document.createElement('div'); box.className = 'stat';
        const k = document.createElement('div'); k.className = 'k'; k.textContent = t.k;
        const v = document.createElement('div'); v.className = 'v' + (t.cls ? ' ' + t.cls : ''); v.textContent = t.v;
        box.appendChild(k); box.appendChild(v);
        if (t.sub) { const s = document.createElement('div'); s.className = 's'; s.textContent = t.sub; box.appendChild(s); }
        statsEl.appendChild(box);
      });

      hudRenderLegsTable(hud, true, offObj);
      return;
    }

    const svg = hud.$s('oySvg');
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const statObj = hudCalcStats(st);
    hud.lastSt = statObj;
    if (st.pAuto !== false) hudFitX(st, statObj);

    const box = hud.$s('oyChartBox');
    const cw = box.clientWidth || hud.customWidth || (hud.wide ? 680 : 510);
    const W = Math.max(340, Math.round(cw));
    const ch = box.clientHeight || 0;
    const Ht = (hud.customHeight > 0 && ch > 120)
      ? Math.max(150, Math.min(720, Math.round(ch)))
      : Math.max(185, Math.min(250, Math.round(W * 0.39)));
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + Ht);

    const base = hudBasePrice(st);
    let lo = Math.max(0, base * (1 + st.pLo / 100));
    let hi = base * (1 + st.pHi / 100);
    if (hi <= lo) hi = lo + 1;

    const xs = [], N = 400;
    for (let i = 0; i <= N; i++) xs.push(lo + (hi - lo) * i / N);
    const ce = (hi - lo) * 1e-6;
    st.legs.forEach((l) => { if (l.type !== 'S' && l.K > lo && l.K < hi) xs.push(l.K - ce, l.K, l.K + ce); });
    xs.sort((a, b) => a - b);

    const ys = xs.map((x) => hudPnl(st, x, st.feeEntry, st.feeEx));
    const gs = xs.map((x) => hudPnl(st, x, false, false));

    let yMin = Math.min(0, Math.min.apply(null, ys), Math.min.apply(null, gs));
    let yMax = Math.max(0, Math.max.apply(null, ys), Math.max.apply(null, gs));
    if (yMax === yMin) { yMax += 1; yMin -= 1; }
    const yp = (yMax - yMin) * 0.1; yMin -= yp; yMax += yp;
    if (hud.yView) { yMin = hud.yView[0]; yMax = hud.yView[1]; }

    const m = { l: 58, r: Number.isFinite(statObj.base) ? 66 : 16, t: 13, b: 26 };
    const ph = Ht - m.t - m.b;
    const yTicks = hudNiceTicks(yMin, yMax, Math.max(4, Math.round(ph / 46)));
    let maxLen = 1;
    yTicks.forEach((t) => { maxLen = Math.max(maxLen, money(t).length); });
    m.l = Math.max(46, Math.round(14 + maxLen * 6.8));
    const pw = W - m.l - m.r;
    const X = (v) => m.l + (v - lo) / (hi - lo) * pw;
    const Y = (v) => m.t + (yMax - v) / (yMax - yMin) * ph;
    const snaps = [];
    hud.geom = { mode: 'payoff', m, pw, ph, W, Ht, lo, hi, X, Y, yMin, yMax, snaps };

    const y0c = Math.min(Math.max(Y(0), m.t), m.t + ph);
    const zeroIn = Y(0) >= m.t && Y(0) <= m.t + ph;

    const pfx = 'oy' + hud.id + '_';
    const defs = hudSvgEl('defs', {}, svg);
    const cp = hudSvgEl('clipPath', { id: pfx + 'Pos' }, defs);
    hudSvgEl('rect', { x: m.l, y: m.t, width: pw, height: Math.max(0, y0c - m.t) }, cp);
    const cn = hudSvgEl('clipPath', { id: pfx + 'Neg' }, defs);
    hudSvgEl('rect', { x: m.l, y: y0c, width: pw, height: Math.max(0, m.t + ph - y0c) }, cn);
    const cb = hudSvgEl('clipPath', { id: pfx + 'Box' }, defs);
    hudSvgEl('rect', { x: m.l, y: m.t, width: pw, height: ph }, cb);

    yTicks.forEach((t) => {
      hudSvgEl('line', { x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t), class: t === 0 ? 'zero' : 'ax' }, svg);
      const tx = hudSvgEl('text', { x: m.l - 6, y: Y(t) + 3.5, 'text-anchor': 'end' }, svg);
      tx.textContent = money(t);
      if (Number.isFinite(statObj.base)) {
        const rt = hudSvgEl('text', { x: m.l + pw + 6, y: Y(t) + 3.5, 'text-anchor': 'start' }, svg);
        rt.textContent = pctStr(t / statObj.base * 100, 2);
      }
    });
    hudNiceTicks(lo, hi, Math.max(4, Math.round(pw / 95))).forEach((t) => {
      hudSvgEl('line', { x1: X(t), x2: X(t), y1: m.t, y2: m.t + ph, class: 'ax' }, svg);
      const tx = hudSvgEl('text', { x: X(t), y: Ht - 8, 'text-anchor': 'middle' }, svg);
      tx.textContent = fa(t);
    });

    const line = xs.map((x, k) => (k ? 'L' : 'M') + X(x).toFixed(1) + ' ' + Y(ys[k]).toFixed(1)).join(' ');
    const area = line + ' L' + X(xs[xs.length - 1]).toFixed(1) + ' ' + Y(0).toFixed(1) + ' L' + X(xs[0]).toFixed(1) + ' ' + Y(0).toFixed(1) + ' Z';
    hudSvgEl('path', { d: area, fill: 'rgba(16,185,129,.16)', 'clip-path': 'url(#' + pfx + 'Pos)' }, svg);
    hudSvgEl('path', { d: area, fill: 'rgba(239,68,68,.15)', 'clip-path': 'url(#' + pfx + 'Neg)' }, svg);

    const showFee = st.feeEntry || st.feeEx;
    hud.$s('oyGrossLeg').classList.toggle('hidden', !showFee);
    if (showFee) {
      const gLine = xs.map((x, k) => (k ? 'L' : 'M') + X(x).toFixed(1) + ' ' + Y(gs[k]).toFixed(1)).join(' ');
      hudSvgEl('path', { d: gLine, class: 'gross', 'clip-path': 'url(#' + pfx + 'Box)' }, svg);
    }

    const ref = st.spotRef, refOk = Number.isFinite(ref) && ref > lo && ref < hi;
    if (refOk) {
      hudSvgEl('line', { x1: X(ref), x2: X(ref), y1: m.t, y2: m.t + ph, class: 'ref' }, svg);
      const rt = hudSvgEl('text', { x: X(ref), y: m.t + 10, 'text-anchor': 'middle', class: 'ref-lbl' }, svg);
      rt.textContent = 'قیمت فعلی';
    }

    hudSvgEl('path', { d: line, class: 'main', 'clip-path': 'url(#' + pfx + 'Box)' }, svg);

    statObj.bes.forEach((b) => {
      if (b > lo && b < hi && zeroIn) {
        const bc = hudSvgEl('circle', { cx: X(b), cy: Y(0), r: 4.5, class: 'be' }, svg);
        snaps.push({ el: bc, S: b, cx: X(b), cy: Y(0), baseR: 4.5, hoverR: 7, kind: 'be', label: 'نقطه سر به سر' });
        const tx = hudSvgEl('text', { x: X(b), y: Y(0) - 8, 'text-anchor': 'middle' }, svg);
        tx.textContent = fa(b, 0);
      }
    });

    if (refOk) {
      const rV = hudPnl(st, ref, st.feeEntry, st.feeEx);
      if (Y(rV) >= m.t && Y(rV) <= m.t + ph) {
        const rc = hudSvgEl('circle', { cx: X(ref), cy: Y(rV), r: 6, class: 'now' }, svg);
        snaps.push({ el: rc, S: ref, cx: X(ref), cy: Y(rV), baseR: 6, hoverR: 8.5, kind: 'now', label: 'قیمت فعلی سهم پایه' });
      }
    }

    hudSvgEl('line', { id: 'oyCross', x1: 0, x2: 0, y1: m.t, y2: m.t + ph, class: 'cross', visibility: 'hidden' }, svg);
    hudSvgEl('circle', { id: 'oyDotMain', r: 4.5, class: 'dot', visibility: 'hidden' }, svg);

    // 3 Compact Summary Stats
    const pctPair = (v) => {
      if (!Number.isFinite(statObj.base)) return '';
      const p = v / statObj.base * 100;
      let s = pctStr(p);
      if (Number.isFinite(statObj.days) && statObj.days > 0) s += ' · ماهانه ' + pctStr(p / statObj.days * 30);
      return s;
    };
    const tiles = [
      { k: 'بیشترین سود', v: statObj.unlimitedProfit ? 'نامحدود' : money(statObj.best), cls: 'gain', sub: statObj.unlimitedProfit ? '' : pctPair(statObj.best) },
      { k: 'بیشترین زیان', v: statObj.unlimitedLoss ? 'نامحدود' : money(statObj.worst), cls: 'loss', sub: statObj.unlimitedLoss ? '' : pctPair(statObj.worst) },
      { k: 'نقطه سر به سر', v: statObj.bes.length ? statObj.bes.map((b) => fa(b, 0)).join('، ') : 'ندارد', cls: '', sub: statObj.jumps && statObj.jumps.length ? 'جهش کارمزد: ' + statObj.jumps.map((b) => fa(b, 0)).join('، ') : (showFee ? 'با کارمزد' : 'بدون کارمزد') }
    ];
    const statsEl = hud.$s('oyStats');
    statsEl.textContent = '';
    tiles.forEach((t) => {
      const box = document.createElement('div'); box.className = 'stat';
      const k = document.createElement('div'); k.className = 'k'; k.textContent = t.k;
      const v = document.createElement('div'); v.className = 'v' + (t.cls ? ' ' + t.cls : ''); v.textContent = t.v;
      box.appendChild(k); box.appendChild(v);
      if (t.sub) { const s = document.createElement('div'); s.className = 's'; s.textContent = t.sub; box.appendChild(s); }
      statsEl.appendChild(box);
    });

    hudRenderLegsTable(hud, false, null);
  }

  function hudApplyLiveQuotes(hud) {
    if (!hud || !hud.st) return;
    const st = hud.st, mode = st.priceMode === 'last' ? 'last' : 'queue';
    const isOff = st.mode === 'offset';
    let latestClock = '';
    st.legs.forEach((l) => {
      const id = hud.legInstIds.get(norm(l.symbol));
      const q = id ? hudAllQuotes.get(id) : null;
      if (q) {
        l.bid = q.bid || 0;
        l.ask = q.ask || 0;
        l.last = q.last || 0;
        if (q.hEven) {
          const cl = fmtClock(q.hEven);
          if (cl && cl > latestClock) latestClock = cl;
        }
      }
      if (l.locked && Number.isFinite(l.manualPrem) && l.manualPrem > 0) {
        l.livePrem = l.manualPrem;
        l.pxTag = 'فیکس';
        return;
      }
      const fallbackPx = isOff && l.sentExitPx > 0 ? l.sentExitPx : l.sentPrem;
      if (!q) { l.livePrem = fallbackPx; l.pxTag = 'ارسال'; return; }
      if (mode === 'queue') {
        const buySide = isOff ? (l.side === -1) : (l.side === 1);
        const qPx = buySide ? q.ask : q.bid;
        if (qPx > 0) { l.livePrem = qPx; l.pxTag = buySide ? 'صف ف' : 'صف خ'; }
        else if (q.last > 0) { l.livePrem = q.last; l.pxTag = 'آخرین'; }
        else if (q.close > 0) { l.livePrem = q.close; l.pxTag = 'پایانی'; }
        else { l.livePrem = fallbackPx; l.pxTag = 'ارسال'; }
      } else {
        if (q.last > 0) { l.livePrem = q.last; l.pxTag = 'آخرین'; }
        else if (q.close > 0) { l.livePrem = q.close; l.pxTag = 'پایانی'; }
        else { l.livePrem = fallbackPx; l.pxTag = 'ارسال'; }
      }
    });
    if (hud.stockInstId) {
      const sq = hudAllQuotes.get(hud.stockInstId);
      if (sq) {
        if (sq.hEven) {
          const cl = fmtClock(sq.hEven);
          if (cl && cl > latestClock) latestClock = cl;
        }
        const sp = sq.last > 0 ? sq.last : (sq.close > 0 ? sq.close : st.sentRef);
        if (Number.isFinite(sp) && sp > 0) st.spotRef = sp;
      }
    }
    if (latestClock) {
      hud.lastClock = latestClock;
      hud.$s('oyClock').textContent = 'آخرین معامله: ' + latestClock;
    }
  }

  async function hudResolveIds(hud) {
    const st = hud.st;
    hud.legInstIds.clear();
    hud.stockInstId = null;
    let firstOptLval30 = '';
    for (const l of st.legs) {
      try {
        const item = await pubSearchInstrument(l.symbol, l.type === 'S');
        if (item && item.instrumentId) {
          hud.legInstIds.set(norm(l.symbol), item.instrumentId);
          if (l.type === 'S' && !hud.stockInstId) hud.stockInstId = item.instrumentId;
          if (!firstOptLval30 && item.lVal30) firstOptLval30 = item.lVal30;
        }
      } catch (e) {}
    }
    if (!hud.stockInstId) {
      const baseSym = st.stockName || guessStockNameFromTitle(firstOptLval30);
      if (baseSym) {
        if (!st.stockName) st.stockName = baseSym;
        try {
          const sItem = await pubSearchInstrument(baseSym, true);
          if (sItem && sItem.instrumentId) hud.stockInstId = sItem.instrumentId;
        } catch (e) {}
      }
    }
  }

  async function hudTickAll() {
    if (hudInFlight || document.hidden || !HUDS.length) return;
    const active = HUDS.filter((h) => h && h.st && Array.isArray(h.st.legs) && h.st.legs.length && !h.paused && !h.minimized);
    if (!active.length) return;
    const idSet = new Set();
    active.forEach((h) => {
      h.legInstIds.forEach((id) => { if (id) idSet.add(id); });
      if (h.stockInstId) idSet.add(h.stockInstId);
    });
    const ids = Array.from(idSet);
    if (!ids.length) {
      active.forEach((h) => hudSetBadge(h, 'err', 'نماد شناسایی نشد'));
      return;
    }
    hudInFlight = true;
    try {
      const { limits, trades } = await pubFetchBatch(ids);
      ids.forEach((id) => {
        const lim = limits.get(id) || {};
        const trd = trades.get(id) || {};
        hudAllQuotes.set(id, {
          bid: lim.bid || 0, bidQty: lim.bidQty || 0,
          ask: lim.ask || 0, askQty: lim.askQty || 0,
          last: trd.last || 0, close: trd.close || 0,
          hEven: trd.hEven || ''
        });
      });
      active.forEach((h) => {
        if (!HUDS.includes(h)) return;
        h.errStreak = 0;
        hudApplyLiveQuotes(h);
        hudRender(h);
        hudSetBadge(h, 'live', h.lastClock ? 'زنده · ' + h.lastClock : 'زنده');
      });
    } catch (e) {
      active.forEach((h) => {
        h.errStreak++;
        hudSetBadge(h, 'err', 'خطای دریافت (' + h.errStreak + ')');
      });
    } finally {
      hudInFlight = false;
    }
  }

  function hudEnsurePoller() {
    if (!hudPollTimer) {
      hudPollTimer = setInterval(hudTickAll, 1500);
    }
  }

  function hudBuildStateFromMeta(meta, opts) {
    const isOff = meta.mode === 'offset';
    const optLocks = opts && Array.isArray(opts.lockedLegs) ? opts.lockedLegs : null;
    return {
      mode: isOff ? 'offset' : 'payoff',
      title: String(meta.title || meta.stratName || (isOff ? 'سود/زیان لحظه‌ای آفست' : 'نمودار زنده استراتژی')),
      stockName: String(meta.stockName || '').trim(),
      size: Number(meta.size) > 0 ? Number(meta.size) : 1000,
      sentRef: Number(meta.ref) > 0 ? Number(meta.ref) : NaN,
      spotRef: Number(meta.ref) > 0 ? Number(meta.ref) : NaN,
      feeEntry: opts && opts.feeEntry !== undefined ? !!opts.feeEntry : meta.feeEntry !== false,
      feeEx: opts && opts.feeEx !== undefined ? !!opts.feeEx : meta.feeEx !== false,
      exMode: meta.exMode === 'itm' ? 'itm' : 'all',
      rates: hudDefaultRates(meta.rates),
      basis: Number.isFinite(Number(meta.basis)) && Number(meta.basis) > 0 ? Number(meta.basis) : NaN,
      realizedPnl: Number.isFinite(Number(meta.realizedPnl)) ? Number(meta.realizedPnl) : 0,
      pLo: Number.isFinite(Number(meta.pLo)) ? Number(meta.pLo) : -30,
      pHi: Number.isFinite(Number(meta.pHi)) ? Number(meta.pHi) : 30,
      pAuto: meta.pAuto !== false,
      priceMode: (opts && opts.priceMode ? opts.priceMode : meta.priceMode) === 'last' ? 'last' : 'queue',
      legs: (Array.isArray(meta.legs) ? meta.legs : []).map((l, idx) => {
        const lk = optLocks && optLocks[idx] ? optLocks[idx] : null;
        const locked = lk ? (!!lk.locked && Number(lk.manualPrem) > 0) : (Number(l.lockedPx) > 0);
        const manualPrem = locked ? Number(lk ? lk.manualPrem : l.lockedPx) : 0;
        const sentExitPx = Number(l.sentExitPx) > 0 ? Number(l.sentExitPx) : 0;
        const sentPrem = Number(l.prem) || 0;
        const initLive = locked ? manualPrem : (isOff ? (sentExitPx > 0 ? sentExitPx : sentPrem) : sentPrem);
        const origQty = Math.max(1, Number(l.qty) || 1);
        const qty = lk && Number(lk.qty) > 0 ? Math.max(1, Math.round(Number(lk.qty))) : origQty;
        return {
          symbol: String(l.symbol || '').trim(),
          type: l.type === 'S' ? 'S' : (l.type === 'P' ? 'P' : 'C'),
          side: Number(l.side) === -1 ? -1 : 1,
          K: l.type === 'S' ? null : Number(l.K),
          sentPrem,
          sentExitPx,
          entrySignedVal: Number.isFinite(Number(l.entrySignedVal)) ? Number(l.entrySignedVal) : null,
          entryFeeRem: Number.isFinite(Number(l.entryFeeRem)) ? Number(l.entryFeeRem) : null,
          livePrem: initLive,
          locked,
          manualPrem,
          qty,
          origQty,
          days: l.type === 'S' ? null : (Number.isFinite(Number(l.days)) ? Number(l.days) : null),
          bid: 0, ask: 0, last: 0, pxTag: locked ? 'فیکس' : 'ارسال'
        };
      })
    };
  }

  function hudPersistLastMeta(meta) {
    if (!meta || !Array.isArray(meta.legs) || !meta.legs.length) return;
    try { chrome.runtime.sendMessage({ type: 'BROKER_SAVE_LAST_HUD', payload: meta }).catch(() => {}); } catch (e) {}
  }

  async function hudReloadMetaInPlace(hud, meta) {
    if (!hud || !meta || !Array.isArray(meta.legs) || !meta.legs.length) return;
    hud.rawMeta = meta;
    hud.history = [];
    hud.yView = null;
    hud.geom = null;
    hud.lastSt = null;
    const tb = hud.$s('oyLegsBody');
    if (tb && tb.dataset) tb.dataset.sig = '';
    hud.st = hudBuildStateFromMeta(meta, {
      feeEntry: hud.st ? hud.st.feeEntry : true,
      feeEx: hud.st ? hud.st.feeEx : true,
      priceMode: hud.st ? hud.st.priceMode : 'queue'
    });
    hud.$s('oyTitle').textContent = hud.st.title;
    hud.$s('oyPxMode').value = hud.st.priceMode;
    hud.$s('oyFeeEntry').checked = hud.st.feeEntry;
    hud.$s('oyFeeEx').checked = hud.st.feeEx;
    hud.$s('oyStarterMsg').classList.add('hidden');
    hudSaveAll();
    hudPersistLastMeta(meta);
    hudRender(hud);
    hudSetBadge(hud, hud.paused ? 'warn' : 'warn', hud.paused ? 'متوقف' : 'در حال اتصال…', true);
    await hudResolveIds(hud);
    hudEnsurePoller();
    await hudTickAll();
  }

  async function hudOpen(meta, opts) {
    const allowEmpty = !!(meta && meta._starter);
    if (!meta || (!allowEmpty && (!Array.isArray(meta.legs) || !meta.legs.length))) return;
    const hud = hudCreateHost(opts);
    hud.rawMeta = meta;

    const st = hudBuildStateFromMeta(meta, opts);
    hud.st = st;
    hud.$s('oyTitle').textContent = st.title;
    hud.$s('oyPxMode').value = st.priceMode;
    hud.$s('oyFeeEntry').checked = st.feeEntry;
    hud.$s('oyFeeEx').checked = st.feeEx;
    hud.$s('oyWide').textContent = hud.wide ? '⤡' : '⤢';
    hud.$s('oyBody').classList.toggle('hidden', hud.minimized);
    hud.$s('oyMin').textContent = hud.minimized ? '▢' : '—';
    hud.$s('oyPause').textContent = hud.paused ? '▶' : '⏸';
    hudSaveAll();
    if (!hudRestoring && st.legs.length) hudPersistLastMeta(meta);

    hudRender(hud);
    if (!st.legs.length) return hud;
    hudSetBadge(hud, hud.paused ? 'warn' : 'warn', hud.paused ? 'متوقف' : 'در حال اتصال…');

    await hudResolveIds(hud);
    hudEnsurePoller();
    await hudTickAll();
    return hud;
  }

  async function openHudFromAction(payload) {
    if (isLogin()) {
      pendingOpenHudOnLogin = payload || {};
      return { ok: true, waitingLogin: true };
    }
    if (HUDS.length > 0) {
      if (HUDS.length === 1 && (!HUDS[0].st || !HUDS[0].st.legs || !HUDS[0].st.legs.length)) {
        const scraped = await scrapeStrategyFormMeta().catch(() => null);
        if (scraped && scraped.legs && scraped.legs.length) {
          await hudReloadMetaInPlace(HUDS[0], scraped);
        }
      }
      HUDS.forEach((h) => {
        if (h.minimized) {
          h.minimized = false;
          h.$s('oyBody').classList.remove('hidden');
          h.$s('oyCard').classList.remove('is-min');
          if (h.customHeight > 0) {
            h.host.style.height = h.customHeight + 'px';
            h.$s('oyCard').classList.add('has-h');
          }
          h.$s('oyMin').textContent = '—';
        }
        hudBringToFront(h);
        hudRender(h);
      });
      hudSaveAll();
      hudTickAll();
      return { ok: true, restored: HUDS.length };
    }

    const scraped = await scrapeStrategyFormMeta().catch(() => null);
    if (scraped && scraped.legs && scraped.legs.length) {
      await hudOpen(scraped);
      return { ok: true, opened: 'scraped' };
    }

    try {
      const raw = sessionStorage.getItem(HUD_STORE_LIST);
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length) {
          let cnt = 0;
          hudRestoring = true;
          try {
            for (const item of list) {
              if (item && item.meta && Array.isArray(item.meta.legs) && item.meta.legs.length) {
                await hudOpen(item.meta, Object.assign({}, item, { minimized: false }));
                cnt++;
              }
            }
          } finally { hudRestoring = false; }
          if (cnt > 0) { hudSaveAll(); return { ok: true, opened: 'session', count: cnt }; }
        }
      }
    } catch (e) {}

    const fb = payload && payload.fallbackMeta;
    if (fb && Array.isArray(fb.legs) && fb.legs.length) {
      await hudOpen(fb);
      return { ok: true, opened: 'fallback' };
    }

    await hudOpen({ title: 'پنجره شناور آپشن‌یار', legs: [], _starter: true });
    return { ok: true, opened: 'starter' };
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && HUDS.length) hudTickAll();
  });

  // بازیابی خودکار پنجره‌های نمودار در صورت رفرش صفحه برآورد استراتژی
  setTimeout(async () => {
    try {
      if (!isStrategy()) return;
      const raw = sessionStorage.getItem(HUD_STORE_LIST);
      if (!raw) return;
      const list = JSON.parse(raw);
      if (!Array.isArray(list) || !list.length) return;
      hudRestoring = true;
      for (const item of list) {
        if (item && item.meta && Array.isArray(item.meta.legs) && item.meta.legs.length) {
          await hudOpen(item.meta, item);
        }
      }
    } catch (e) {}
    finally {
      hudRestoring = false;
      if (HUDS.length) hudSaveAll();
    }
  }, 900);
})();
