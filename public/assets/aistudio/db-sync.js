// db-sync.js — همگام‌سازی دوطرفه IndexedDB افزونه با فایل محلی optionyar.db (sql.js)
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const faNum = (n) => (n == null || !isFinite(n)) ? '—' : Number(n).toLocaleString('fa-IR');
  const fmtTime = (ms) => {
    if (!ms) return '—';
    try { return new Date(ms).toLocaleString('fa-IR', { hour: '2-digit', minute: '2-digit', month: 'numeric', day: 'numeric' }); }
    catch (e) { return '—'; }
  };

  const MODE = (new URLSearchParams(location.search).get('mode') === 'research') ? 'research' : 'market';
  const IS_RESEARCH = MODE === 'research';
  const HANDLE_KEY = IS_RESEARCH ? 'optionyar_research_db' : 'optionyar_db';
  const PICKER_ID = IS_RESEARCH ? 'optionyar_research_sqlite_db' : 'optionyar_sqlite_db';
  const DEFAULT_DB_NAME = IS_RESEARCH ? 'optionyar-research.db' : 'optionyar.db';

  let SQL = null;
  let currentHandle = null;
  let fallbackBuffer = null;
  let fallbackName = '';
  let busy = false;

  const logLines = [];
  function log(msg) {
    const line = '[' + new Date().toLocaleTimeString('en-GB', { hour12: false }) + '] ' + msg;
    logLines.push(line);
    if (logLines.length > 200) logLines.shift();
    const box = $('logBox');
    box.hidden = false;
    box.textContent = logLines.join('\n');
    box.scrollTop = box.scrollHeight;
  }

  function setStatus(text, cls) {
    const el = $('statusBox');
    el.className = 'status' + (cls ? ' ' + cls : '');
    el.textContent = text;
  }

  function setBusy(v) {
    busy = v;
    ['btnPick', 'btnCreate', 'btnPull', 'btnPush', 'btnCsv', 'btnRefresh'].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = v;
    });
  }

  function updateFileLabel() {
    if (currentHandle) {
      $('fileLabel').textContent = currentHandle.name + ' (متصل به فایل دیسک)';
    } else if (fallbackBuffer) {
      $('fileLabel').textContent = (fallbackName || DEFAULT_DB_NAME) + ' (بارگذاری‌شده در حافظه)';
    } else {
      $('fileLabel').textContent = 'هنوز فایلی انتخاب نشده است';
    }
  }

  async function refreshStats() {
    if (IS_RESEARCH) {
      const st = await OY_IDB.getLabStats();
      $('stContracts').textContent = faNum(st.oppsCount || 0);
      $('stCP').textContent = 'فعال: ' + faNum(st.activeCount || 0);
      $('stUnderlyings').textContent = faNum(st.underlyingsCount || 0);
      $('stChainAt').textContent = st.lastLabCaptureAt ? ('آخرین ثبت: ' + fmtTime(st.lastLabCaptureAt)) : 'بدون رصد ثبت‌شده';
      $('stDaily').textContent = faNum(st.dailyCount || 0);
      $('stDailyAt').textContent = 'خلاصه یک ردیف به‌ازای هر روز';
      if ($('stArchived')) {
        $('stArchived').textContent = faNum(st.eventsCount || 0);
        $('stArchivedAt').textContent = 'عبور از تارگت ۵۰٪ / ۱۰۰٪ و اوج';
      }
      $('stScreen').textContent = st.dbFileName ? 'متصل' : '—';
      $('stScreenDate').textContent = st.lastLabSyncAt ? ('همگام‌سازی: ' + fmtTime(st.lastLabSyncAt)) : 'هنوز همگام نشده';
      return st;
    }
    const st = await OY_IDB.getStats();
    $('stContracts').textContent = faNum(st.contractsCount);
    $('stCP').textContent = 'کال: ' + faNum(st.callsCount) + ' · پوت: ' + faNum(st.putsCount);
    $('stUnderlyings').textContent = faNum(st.underlyingsCount);
    $('stChainAt').textContent = st.lastChainAt ? ('بروزرسانی: ' + fmtTime(st.lastChainAt)) : 'زنجیره دریافت نشده';
    $('stDaily').textContent = faNum(st.dailyPricesCount);
    $('stDailyAt').textContent = st.lastDailyAt ? ('بروزرسانی: ' + fmtTime(st.lastDailyAt)) : 'سابقه دریافت نشده';
    if ($('stArchived')) {
      $('stArchived').textContent = faNum(st.archivedCount || 0);
      $('stArchivedAt').textContent = st.lastArchiveAt ? ('بروزرسانی: ' + fmtTime(st.lastArchiveAt)) : 'بدون سابقه روزانه';
    }
    $('stScreen').textContent = st.latestScreenDate
      ? (faNum(st.latestPassed) + ' / ' + faNum(st.latestContracts))
      : '—';
    $('stScreenDate').textContent = st.latestScreenDate
      ? ('تاریخ: ' + st.latestScreenDate + ' (پایه: ' + faNum(st.latestUPassed) + '/' + faNum(st.latestUnderlyings) + ')')
      : 'غربالگری اجرا نشده';
    return st;
  }

  async function loadSavedHandle() {
    try {
      const rec = await OY_IDB.getOne('handles', HANDLE_KEY);
      if (rec && rec.handle) {
        currentHandle = rec.handle;
        updateFileLabel();
      }
    } catch (e) {}
  }

  async function saveHandle(handle) {
    currentHandle = handle;
    fallbackBuffer = null;
    fallbackName = '';
    try {
      await OY_IDB.putOne('handles', {
        id: HANDLE_KEY,
        handle,
        name: handle.name,
        savedAt: Date.now(),
      });
    } catch (e) {}
    updateFileLabel();
  }

  async function verifyHandlePermission(handle, write) {
    const opts = { mode: write ? 'readwrite' : 'read' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if ((await handle.requestPermission(opts)) === 'granted') return true;
    return false;
  }

  function ensureSchema(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS contracts (
        option_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        underlying TEXT NOT NULL,
        option_type TEXT NOT NULL,
        strike REAL NOT NULL,
        expiry TEXT NOT NULL,
        multiplier REAL NOT NULL,
        underlying_id TEXT,
        last_price REAL,
        close_price REAL,
        last_date TEXT,
        fetched_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS daily_prices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stock_id TEXT NOT NULL,
        trade_date TEXT NOT NULL,
        open_price REAL,
        high_price REAL,
        low_price REAL,
        close_price REAL,
        last_price REAL,
        volume REAL,
        trade_count INTEGER,
        trade_value REAL,
        raw_json TEXT,
        fetched_at INTEGER,
        UNIQUE(stock_id, trade_date)
      );
      CREATE INDEX IF NOT EXISTS idx_daily_prices_stock_date ON daily_prices(stock_id, trade_date);
      CREATE TABLE IF NOT EXISTS underlying_screen (
        underlying TEXT NOT NULL,
        underlying_id TEXT,
        trade_date TEXT NOT NULL,
        mean_volume REAL,
        mean_trade_count REAL,
        mean_trade_value REAL,
        sigma_daily REAL,
        liquidity_stability REAL,
        volume_cv REAL,
        active_days INTEGER,
        total_days INTEGER,
        cal_days INTEGER,
        avg_mode TEXT,
        lookback_days INTEGER,
        passed INTEGER,
        reason TEXT,
        fetched_at INTEGER,
        PRIMARY KEY(underlying, trade_date)
      );
      CREATE TABLE IF NOT EXISTS contract_screen (
        option_id TEXT NOT NULL,
        symbol TEXT,
        underlying TEXT,
        underlying_id TEXT,
        option_type TEXT,
        expiry TEXT,
        strike REAL,
        trade_date TEXT NOT NULL,
        mean_volume REAL,
        median_volume REAL,
        mean_trade_count REAL,
        mean_trade_value REAL,
        liquidity_stability REAL,
        liquidity_score REAL,
        volume_cv REAL,
        mean_spread_rel REAL,
        p95_spread_rel REAL,
        mean_bid_vol REAL,
        mean_ask_vol REAL,
        sigma_price REAL,
        open_interest REAL,
        days_to_maturity INTEGER,
        active_days INTEGER,
        total_days INTEGER,
        cal_days INTEGER,
        avg_mode TEXT,
        lookback_days INTEGER,
        last_price REAL,
        is_new INTEGER,
        passed INTEGER,
        reason TEXT,
        stage TEXT,
        fetched_at INTEGER,
        PRIMARY KEY(option_id, trade_date)
      );
      CREATE TABLE IF NOT EXISTS expired_archive (
        option_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        underlying TEXT,
        underlying_id TEXT,
        option_type TEXT,
        strike REAL,
        expiry TEXT,
        multiplier REAL,
        last_price REAL,
        close_price REAL,
        last_date TEXT,
        archived_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS contract_metrics (
        option_id TEXT NOT NULL,
        trade_date TEXT NOT NULL,
        iv REAL,
        delta REAL,
        gamma REAL,
        theta REAL,
        vega REAL,
        moneyness REAL,
        PRIMARY KEY(option_id, trade_date)
      );
      CREATE TABLE IF NOT EXISTS api_raw (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        endpoint TEXT,
        payload TEXT,
        fetched_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        option_id TEXT,
        trade_date TEXT,
        trade_no INTEGER,
        time_int INTEGER,
        volume INTEGER,
        price REAL,
        raw_json TEXT,
        UNIQUE(option_id, trade_date, trade_no)
      );
      CREATE TABLE IF NOT EXISTS order_books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        option_id TEXT,
        trade_date TEXT,
        idn INTEGER,
        d_even INTEGER,
        time_int INTEGER,
        ref_id TEXT,
        level INTEGER,
        bid_price REAL,
        bid_volume INTEGER,
        bid_count INTEGER,
        ask_price REAL,
        ask_volume INTEGER,
        ask_count INTEGER,
        raw_json TEXT,
        UNIQUE(option_id, trade_date, time_int, level, ref_id)
      );
    `);
    const migrations = [
      'ALTER TABLE contracts ADD COLUMN last_price REAL',
      'ALTER TABLE contracts ADD COLUMN close_price REAL',
      'ALTER TABLE contracts ADD COLUMN last_date TEXT',
      'ALTER TABLE daily_prices ADD COLUMN last_price REAL',
      'ALTER TABLE underlying_screen ADD COLUMN active_days INTEGER',
      'ALTER TABLE underlying_screen ADD COLUMN total_days INTEGER',
      'ALTER TABLE underlying_screen ADD COLUMN cal_days INTEGER',
      'ALTER TABLE underlying_screen ADD COLUMN avg_mode TEXT',
      'ALTER TABLE underlying_screen ADD COLUMN lookback_days INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN option_type TEXT',
      'ALTER TABLE contract_screen ADD COLUMN median_volume REAL',
      'ALTER TABLE contract_screen ADD COLUMN mean_trade_value REAL',
      'ALTER TABLE contract_screen ADD COLUMN liquidity_score REAL',
      'ALTER TABLE contract_screen ADD COLUMN active_days INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN total_days INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN cal_days INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN avg_mode TEXT',
      'ALTER TABLE contract_screen ADD COLUMN lookback_days INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN last_price REAL',
      'ALTER TABLE contract_screen ADD COLUMN is_new INTEGER',
      'ALTER TABLE contracts ADD COLUMN fetched_at INTEGER',
      'ALTER TABLE daily_prices ADD COLUMN fetched_at INTEGER',
      'ALTER TABLE underlying_screen ADD COLUMN fetched_at INTEGER',
      'ALTER TABLE contract_screen ADD COLUMN fetched_at INTEGER',
    ];
    for (const sql of migrations) {
      try { db.run(sql); } catch (e) {}
    }
  }

  function tableExists(db, name) {
    const res = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='" + name.replace(/'/g, '') + "'");
    return !!(res && res.length && res[0].values && res[0].values.length);
  }

  function getTableColumns(db, tableName) {
    const set = new Set();
    try {
      const rows = queryObjects(db, 'PRAGMA table_info(' + tableName.replace(/[^a-zA-Z0-9_]/g, '') + ')');
      for (const r of rows) {
        if (r && r.name) set.add(String(r.name));
      }
    } catch (e) {}
    return set;
  }

  function queryObjects(db, sql) {
    const stmt = db.prepare(sql);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  async function notifyAppUpdated(status) {
    try {
      await chrome.runtime.sendMessage({
        type: IS_RESEARCH ? 'RESEARCH_DB_NOTIFY_UPDATED' : 'DB_NOTIFY_UPDATED',
        status,
      });
    } catch (e) {}
  }

  async function pickExistingFile() {
    if (window.showOpenFilePicker) {
      try {
        const [handle] = await window.showOpenFilePicker({
          id: PICKER_ID,
          multiple: false,
          types: [{ description: 'SQLite Database', accept: { 'application/x-sqlite3': ['.db', '.sqlite', '.sqlite3'] } }],
        });
        if (handle) {
          await saveHandle(handle);
          setStatus('فایل «' + handle.name + '» متصل شد.', 'ok');
          log('Selected file handle: ' + handle.name);
        }
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    $('fileInput').click();
  }

  async function createNewFile() {
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          id: PICKER_ID,
          suggestedName: DEFAULT_DB_NAME,
          types: [{ description: 'SQLite Database', accept: { 'application/x-sqlite3': ['.db'] } }],
        });
        if (handle) {
          await saveHandle(handle);
          setStatus('فایل جدید «' + handle.name + '» انتخاب شد؛ برای نوشتن داده‌ها دکمه «ذخیره و همگام‌سازی» را بزنید.', 'ok');
          log('Created save handle: ' + handle.name);
        }
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    currentHandle = null;
    fallbackBuffer = new Uint8Array(0);
    fallbackName = DEFAULT_DB_NAME;
    updateFileLabel();
    setStatus('حالت ساخت فایل جدید فعال شد؛ پس از زدن «ذخیره و همگام‌سازی»، فایل دانلود می‌شود.', 'ok');
  }

  async function readCurrentBytes(needWrite) {
    if (currentHandle) {
      const ok = await verifyHandlePermission(currentHandle, needWrite);
      if (!ok) throw new Error('مجوز دسترسی به فایل روی دیسک داده نشد.');
      const file = await currentHandle.getFile();
      const buf = await file.arrayBuffer();
      return new Uint8Array(buf);
    }
    if (fallbackBuffer) return fallbackBuffer;
    return null;
  }

  async function pullFromSqlite() {
    if (busy) return;
    if (!SQL) { setStatus('موتور SQLite هنوز آماده نیست.', 'warn'); return; }
    setBusy(true);
    setStatus('در حال خواندن optionyar.db و ادغام هوشمند در مرورگر…', '');
    try {
      let bytes = await readCurrentBytes(false);
      if (!bytes || !bytes.length) {
        await pickExistingFile();
        bytes = await readCurrentBytes(false);
      }
      if (!bytes || !bytes.length) {
        setStatus('فایل معتبری انتخاب نشد یا خالی است.', 'warn');
        return;
      }

      const db = new SQL.Database(bytes);
      try {
        let nContracts = 0, nDaily = 0, nDailySkipped = 0, nUScreen = 0, nCScreen = 0, nMetrics = 0;
        const today = OY_IDB.todayIso();
        const expPolicy = await OY_IDB.getExpiredDailyPolicy();
        const keepExpiredHistory = (expPolicy === 'keep');

        const [idbContracts, idbUScreens, idbCScreens, idbArchived] = await Promise.all([
          OY_IDB.getAll('contracts'),
          OY_IDB.getAll('underlying_screen'),
          OY_IDB.getAll('contract_screen'),
          OY_IDB.getAll('expired_archive'),
        ]);
        const prevCMap = new Map();
        for (const c of idbContracts) prevCMap.set(String(c.option_id), c);
        const prevUMap = new Map();
        for (const u of idbUScreens) prevUMap.set(u.underlying + '|' + u.trade_date, u);
        const prevCSMap = new Map();
        for (const s of idbCScreens) prevCSMap.set(s.option_id + '|' + s.trade_date, s);
        const prevArchMap = new Map();
        for (const a of idbArchived) prevArchMap.set(String(a.option_id), a);

        const underlyingIdSet = new Set();
        const expiredOptSet = new Set();
        for (const c of idbContracts) {
          if (c.underlying_id) underlyingIdSet.add(String(c.underlying_id));
        }
        for (const a of idbArchived) {
          if (a.underlying_id) underlyingIdSet.add(String(a.underlying_id));
          if (a.option_id) expiredOptSet.add(String(a.option_id));
        }

        const cTypeMap = {};
        if (tableExists(db, 'contracts')) {
          const rows = queryObjects(db, 'SELECT * FROM contracts');
          const mergedContracts = [];
          for (const r of rows) {
            if (!r.option_id || !r.symbol) continue;
            const oid = String(r.option_id);
            const typ = String(r.option_type || 'C').trim().toUpperCase().startsWith('P') ? 'P' : 'C';
            cTypeMap[oid] = typ;
            const uid = r.underlying_id != null ? String(r.underlying_id) : '';
            if (uid) underlyingIdSet.add(uid);
            const exp = OY_IDB.cleanDate(r.expiry);
            if (exp && exp < today) expiredOptSet.add(oid);

            const incLastDate = r.last_date != null ? OY_IDB.cleanDate(r.last_date) : '';
            const incLp = r.last_price != null ? Number(r.last_price) || 0 : 0;
            const incCp = r.close_price != null ? Number(r.close_price) || 0 : 0;
            const incFetched = Number(r.fetched_at) || 0;
            const prev = prevCMap.get(oid);

            if (prev) {
              const prevDt = prev.last_date || '';
              const prevFetched = Number(prev.fetched_at || prev.updated_at || 0);
              const browserIsNewer = (prevDt > incLastDate) || (prevDt === incLastDate && prevFetched > incFetched);
              if (browserIsNewer) {
                // قرارداد موجود در مرورگر تازه‌تر است؛ فقط فیلدهای ناقص تکمیل می‌شوند
                mergedContracts.push(Object.assign({}, prev, {
                  symbol: prev.symbol || String(r.symbol),
                  underlying: prev.underlying || String(r.underlying || ''),
                  underlying_id: prev.underlying_id || uid,
                  strike: prev.strike || Number(r.strike) || 0,
                  expiry: prev.expiry || exp,
                  multiplier: prev.multiplier || Number(r.multiplier) || 1000,
                  fetched_at: prevFetched || incFetched || Date.now(),
                }));
                continue;
              }
              mergedContracts.push({
                option_id: oid,
                symbol: String(r.symbol),
                underlying: String(r.underlying || prev.underlying || ''),
                option_type: typ,
                strike: Number(r.strike) || prev.strike || 0,
                expiry: exp || prev.expiry,
                multiplier: Number(r.multiplier) || prev.multiplier || 1000,
                underlying_id: uid || prev.underlying_id || '',
                last_price: incLp > 0 ? incLp : (prev.last_price || 0),
                close_price: incCp > 0 ? incCp : (prev.close_price || 0),
                last_date: incLastDate || prevDt,
                updated_at: Math.max(Date.now(), Number(prev.updated_at) || 0),
                fetched_at: incFetched || prevFetched || Date.now(),
              });
            } else {
              mergedContracts.push({
                option_id: oid,
                symbol: String(r.symbol),
                underlying: String(r.underlying || ''),
                option_type: typ,
                strike: Number(r.strike) || 0,
                expiry: exp,
                multiplier: Number(r.multiplier) || 1000,
                underlying_id: uid,
                last_price: incLp,
                close_price: incCp,
                last_date: incLastDate,
                updated_at: Date.now(),
                fetched_at: incFetched || Date.now(),
              });
            }
          }
          nContracts = await OY_IDB.putMany('contracts', mergedContracts);
          log('Pulled & merged contracts: ' + nContracts);
        }

        if (tableExists(db, 'expired_archive')) {
          const rows = queryObjects(db, 'SELECT * FROM expired_archive');
          const mapped = [];
          for (const r of rows) {
            if (!r.option_id || !r.symbol) continue;
            const oid = String(r.option_id);
            expiredOptSet.add(oid);
            if (r.underlying_id) underlyingIdSet.add(String(r.underlying_id));
            const incDt = r.last_date != null ? OY_IDB.cleanDate(r.last_date) : OY_IDB.cleanDate(r.expiry);
            const incLp = Number(r.last_price) || 0;
            const incCp = Number(r.close_price) || 0;
            const incArch = Number(r.archived_at) || Date.now();
            const prev = prevArchMap.get(oid);
            if (prev && (prev.last_date || '') > incDt) {
              mapped.push(Object.assign({}, prev, {
                last_price: prev.last_price > 0 ? prev.last_price : incLp,
                close_price: prev.close_price > 0 ? prev.close_price : incCp,
              }));
            } else {
              mapped.push({
                option_id: oid,
                symbol: String(r.symbol),
                underlying: r.underlying != null ? String(r.underlying) : (prev ? prev.underlying : ''),
                underlying_id: r.underlying_id != null ? String(r.underlying_id) : (prev ? prev.underlying_id : ''),
                option_type: String(r.option_type || (prev && prev.option_type) || 'C').trim().toUpperCase().startsWith('P') ? 'P' : 'C',
                strike: Number(r.strike) || (prev ? prev.strike : 0) || 0,
                expiry: OY_IDB.cleanDate(r.expiry) || (prev ? prev.expiry : ''),
                multiplier: Number(r.multiplier) || (prev ? prev.multiplier : 1000) || 1000,
                last_price: incLp > 0 ? incLp : (prev ? prev.last_price || 0 : 0),
                close_price: incCp > 0 ? incCp : (prev ? prev.close_price || 0 : 0),
                last_date: incDt || (prev ? prev.last_date || '' : ''),
                archived_at: Math.max(incArch, prev ? Number(prev.archived_at) || 0 : 0),
              });
            }
          }
          const nArch = await OY_IDB.putMany('expired_archive', mapped);
          if (nArch) log('Pulled & merged expired_archive: ' + nArch);
        }

        if (tableExists(db, 'daily_prices')) {
          const existingDaily = new Map();
          await OY_IDB.iterateDailyBatches(4000, async (batch) => {
            for (const d of batch) {
              existingDaily.set(d.stock_id + '|' + d.trade_date, {
                op: Number(d.open_price) || 0,
                hp: Number(d.high_price) || 0,
                lw: Number(d.low_price) || 0,
                lp: Number(d.last_price) || 0,
                cp: Number(d.close_price) || 0,
                vol: Number(d.volume) || 0,
                trd: Number(d.trade_count) || 0,
                val: Number(d.trade_value) || 0,
                fetched_at: Number(d.fetched_at) || 0,
              });
            }
          });

          const dCols = getTableColumns(db, 'daily_prices');
          const selectCols = 'stock_id, trade_date, open_price, high_price, low_price, close_price, ' +
            (dCols.has('last_price') ? 'last_price, ' : '') +
            (dCols.has('fetched_at') ? 'fetched_at, ' : '') +
            'volume, trade_count, trade_value';
          const stmt = db.prepare('SELECT ' + selectCols + ' FROM daily_prices');
          let batch = [];
          while (stmt.step()) {
            const r = stmt.getAsObject();
            const sid = r.stock_id != null ? String(r.stock_id) : '';
            const td = OY_IDB.cleanDate(r.trade_date);
            if (!sid || !td) continue;
            // اگر گزینهٔ نگهداری سابقه منقضی‌ها خاموش باشد، از ورود تاریخچه‌ی روزانه‌ی قراردادهای سررسیدشده جلوگیری می‌شود
            if (!keepExpiredHistory && expiredOptSet.has(sid) && !underlyingIdSet.has(sid)) {
              nDailySkipped++;
              continue;
            }
            const cp = Number(r.close_price) || 0;
            const op = Number(r.open_price) || 0;
            const hp = Number(r.high_price) || 0;
            const lw = Number(r.low_price) || 0;
            const rawLp = dCols.has('last_price') && r.last_price != null ? Number(r.last_price) || 0 : 0;
            const lp = rawLp > 0 ? rawLp : (cp || op || 0);
            const vol = Number(r.volume) || 0;
            const trd = Math.round(Number(r.trade_count) || 0);
            const val = Number(r.trade_value) || 0;
            const incFetched = (dCols.has('fetched_at') && r.fetched_at != null) ? Number(r.fetched_at) || 0 : 0;

            const prevD = existingDaily.get(sid + '|' + td);
            if (prevD && prevD.fetched_at > incFetched) {
              // دادهٔ مرورگر جدیدتر است؛ مقدارهای غیرصفر مرورگر حفظ می‌شوند
              batch.push({
                stock_id: sid,
                trade_date: td,
                open_price: prevD.op > 0 ? prevD.op : op,
                high_price: prevD.hp > 0 ? prevD.hp : hp,
                low_price: prevD.lw > 0 ? prevD.lw : lw,
                close_price: prevD.cp > 0 ? prevD.cp : cp,
                last_price: prevD.lp > 0 ? prevD.lp : lp,
                volume: prevD.vol > 0 ? prevD.vol : vol,
                trade_count: prevD.trd > 0 ? prevD.trd : trd,
                trade_value: prevD.val > 0 ? prevD.val : val,
                fetched_at: prevD.fetched_at,
              });
            } else {
              batch.push({
                stock_id: sid,
                trade_date: td,
                open_price: op > 0 ? op : (prevD ? prevD.op : 0),
                high_price: hp > 0 ? hp : (prevD ? prevD.hp : 0),
                low_price: lw > 0 ? lw : (prevD ? prevD.lw : 0),
                close_price: cp > 0 ? cp : (prevD ? prevD.cp : 0),
                last_price: (rawLp > 0) ? rawLp : ((prevD && prevD.lp > 0) ? prevD.lp : lp),
                volume: vol > 0 ? vol : (prevD ? prevD.vol : 0),
                trade_count: trd > 0 ? trd : (prevD ? prevD.trd : 0),
                trade_value: val > 0 ? val : (prevD ? prevD.val : 0),
                fetched_at: incFetched || (prevD ? prevD.fetched_at : 0),
              });
            }
            if (batch.length >= 4000) {
              nDaily += await OY_IDB.putMany('daily_prices', batch);
              batch = [];
              setStatus('در حال ادغام قیمت‌های روزانه: ' + faNum(nDaily) + ' ردیف…', '');
            }
          }
          stmt.free();
          if (batch.length) nDaily += await OY_IDB.putMany('daily_prices', batch);
          log('Pulled & merged daily_prices: ' + nDaily + (nDailySkipped ? ' (skipped expired rows: ' + nDailySkipped + ')' : ''));
        }

        if (tableExists(db, 'underlying_screen')) {
          const rows = queryObjects(db, 'SELECT * FROM underlying_screen');
          const mapped = rows.filter((r) => r.underlying && r.trade_date).map((r) => {
            const td = OY_IDB.cleanDate(r.trade_date);
            const key = String(r.underlying) + '|' + td;
            const prev = prevUMap.get(key);
            const incFetched = Number(r.fetched_at) || 0;
            const prevFetched = Number(prev && prev.fetched_at || 0);
            if (prev && prevFetched > incFetched) return prev;
            return {
              underlying: String(r.underlying),
              underlying_id: r.underlying_id != null ? String(r.underlying_id) : (prev ? prev.underlying_id : ''),
              trade_date: td,
              mean_volume: Number(r.mean_volume) || 0,
              mean_trade_count: Number(r.mean_trade_count) || 0,
              mean_trade_value: Number(r.mean_trade_value) || 0,
              sigma_daily: Number(r.sigma_daily) || 0,
              liquidity_stability: Number(r.liquidity_stability) || 0,
              volume_cv: Number(r.volume_cv) || 0,
              active_days: r.active_days != null ? Number(r.active_days) : (prev && prev.active_days != null ? prev.active_days : undefined),
              total_days: r.total_days != null ? Number(r.total_days) : (prev && prev.total_days != null ? prev.total_days : undefined),
              cal_days: r.cal_days != null ? Number(r.cal_days) : (prev && prev.cal_days != null ? prev.cal_days : undefined),
              avg_mode: r.avg_mode != null ? String(r.avg_mode) : (prev && prev.avg_mode ? prev.avg_mode : undefined),
              lookback_days: r.lookback_days != null ? Number(r.lookback_days) : (prev && prev.lookback_days != null ? prev.lookback_days : undefined),
              passed: Number(r.passed) ? 1 : 0,
              reason: r.reason != null ? String(r.reason) : '',
              fetched_at: incFetched || prevFetched || Date.now(),
            };
          });
          nUScreen = await OY_IDB.putMany('underlying_screen', mapped);
          log('Pulled underlying_screen: ' + nUScreen);
        }

        if (tableExists(db, 'contract_screen')) {
          const rows = queryObjects(db, 'SELECT * FROM contract_screen');
          const mapped = rows.filter((r) => r.option_id && r.trade_date).map((r) => {
            const oid = String(r.option_id);
            const td = OY_IDB.cleanDate(r.trade_date);
            const prev = prevCSMap.get(oid + '|' + td);
            const incFetched = Number(r.fetched_at) || 0;
            const prevFetched = Number(prev && prev.fetched_at || 0);
            if (prev && prevFetched > incFetched) return prev;
            const incStage = r.stage != null ? String(r.stage) : 'initial';
            const keepSecondary = prev && prev.stage === 'secondary' && incStage === 'initial';
            return {
              option_id: oid,
              symbol: r.symbol != null ? String(r.symbol) : (prev ? prev.symbol : ''),
              underlying: r.underlying != null ? String(r.underlying) : (prev ? prev.underlying : ''),
              underlying_id: r.underlying_id != null ? String(r.underlying_id) : (prev ? prev.underlying_id : ''),
              option_type: r.option_type != null
                ? (String(r.option_type).trim().toUpperCase().startsWith('P') ? 'P' : 'C')
                : (cTypeMap[oid] || (prev && prev.option_type) || 'C'),
              expiry: OY_IDB.cleanDate(r.expiry) || (prev ? prev.expiry : ''),
              strike: Number(r.strike) || (prev ? prev.strike : 0) || 0,
              trade_date: td,
              mean_volume: Number(r.mean_volume) || 0,
              median_volume: r.median_volume != null ? Number(r.median_volume) : (prev && prev.median_volume != null ? prev.median_volume : (Number(r.mean_volume) || 0)),
              mean_trade_count: Number(r.mean_trade_count) || 0,
              mean_trade_value: r.mean_trade_value != null ? Number(r.mean_trade_value) : (prev && prev.mean_trade_value != null ? prev.mean_trade_value : 0),
              liquidity_stability: Number(r.liquidity_stability) || 0,
              liquidity_score: r.liquidity_score != null ? Number(r.liquidity_score) : (prev ? prev.liquidity_score : undefined),
              volume_cv: Number(r.volume_cv) || 0,
              mean_spread_rel: r.mean_spread_rel != null ? Number(r.mean_spread_rel) : (prev ? prev.mean_spread_rel : undefined),
              p95_spread_rel: r.p95_spread_rel != null ? Number(r.p95_spread_rel) : (prev ? prev.p95_spread_rel : undefined),
              mean_bid_vol: r.mean_bid_vol != null ? Number(r.mean_bid_vol) : (prev ? prev.mean_bid_vol : undefined),
              mean_ask_vol: r.mean_ask_vol != null ? Number(r.mean_ask_vol) : (prev ? prev.mean_ask_vol : undefined),
              sigma_price: Number(r.sigma_price) || 0,
              open_interest: r.open_interest != null ? Number(r.open_interest) : (prev ? prev.open_interest : undefined),
              days_to_maturity: Math.round(Number(r.days_to_maturity) || 0),
              active_days: r.active_days != null ? Number(r.active_days) : (prev && prev.active_days != null ? prev.active_days : undefined),
              total_days: r.total_days != null ? Number(r.total_days) : (prev && prev.total_days != null ? prev.total_days : undefined),
              cal_days: r.cal_days != null ? Number(r.cal_days) : (prev && prev.cal_days != null ? prev.cal_days : undefined),
              avg_mode: r.avg_mode != null ? String(r.avg_mode) : (prev && prev.avg_mode ? prev.avg_mode : undefined),
              lookback_days: r.lookback_days != null ? Number(r.lookback_days) : (prev && prev.lookback_days != null ? prev.lookback_days : undefined),
              last_price: r.last_price != null ? Number(r.last_price) : (prev && prev.last_price != null ? prev.last_price : undefined),
              is_new: r.is_new != null ? (Number(r.is_new) ? 1 : 0) : (prev && prev.is_new != null ? (Number(prev.is_new) ? 1 : 0) : (r.reason === 'new_contract' ? 1 : 0)),
              passed: keepSecondary ? prev.passed : (Number(r.passed) ? 1 : 0),
              reason: keepSecondary ? prev.reason : (r.reason != null ? String(r.reason) : ''),
              stage: keepSecondary ? 'secondary' : incStage,
              fetched_at: incFetched || prevFetched || Date.now(),
            };
          });
          nCScreen = await OY_IDB.putMany('contract_screen', mapped);
          log('Pulled contract_screen: ' + nCScreen);
        }

        if (tableExists(db, 'contract_metrics')) {
          const rows = queryObjects(db, 'SELECT * FROM contract_metrics');
          const mapped = rows.filter((r) => r.option_id && r.trade_date).map((r) => ({
            option_id: String(r.option_id),
            trade_date: OY_IDB.cleanDate(r.trade_date),
            iv: r.iv != null ? Number(r.iv) : null,
            delta: r.delta != null ? Number(r.delta) : null,
            gamma: r.gamma != null ? Number(r.gamma) : null,
            theta: r.theta != null ? Number(r.theta) : null,
            vega: r.vega != null ? Number(r.vega) : null,
            moneyness: r.moneyness != null ? Number(r.moneyness) : null,
          }));
          nMetrics = await OY_IDB.putMany('contract_metrics', mapped);
          log('Pulled contract_metrics: ' + nMetrics);
        }

        const archRes = await OY_IDB.archiveExpired();
        if (archRes.archivedNow || archRes.deletedDailyStocks) {
          log('Archived expired contracts: ' + archRes.archivedNow + ', freed daily stocks: ' + archRes.deletedDailyStocks);
        }
        await OY_IDB.setMeta('lastSyncAt', Date.now());
        const st = await refreshStats();
        await notifyAppUpdated(st);
        setStatus(
          'همگام‌سازی و ادغام از فایل با موفقیت انجام شد: ' +
          faNum(nContracts) + ' قرارداد، ' +
          faNum(nDaily) + ' قیمت روزانه، ' +
          faNum(nCScreen) + ' نتیجه غربال و ' +
          faNum(nMetrics) + ' متریک' +
          (archRes.archivedNow ? (' (بایگانی سررسیدشده: ' + faNum(archRes.archivedNow) + ')') : '') + '.',
          'ok'
        );
      } finally {
        db.close();
      }
    } catch (e) {
      log('PULL ERROR: ' + (e && e.message || e));
      setStatus('خطا در خواندن optionyar.db: ' + ((e && e.message) || e), 'err');
    } finally {
      setBusy(false);
    }
  }

  function prepareWithFallback(db, primarySql, fallbackSql, label) {
    try {
      return db.prepare(primarySql);
    } catch (e) {
      log('SQLite upsert fallback (' + (label || 'query') + '): ' + ((e && e.message) || e));
      return db.prepare(fallbackSql);
    }
  }

  async function pushToSqlite() {
    if (busy) return;
    if (!SQL) { setStatus('موتور SQLite هنوز آماده نیست.', 'warn'); return; }
    setBusy(true);
    setStatus('در حال آماده‌سازی داده‌ها برای ذخیره در optionyar.db…', '');
    try {
      let existingBytes = null;
      if (currentHandle) {
        try { existingBytes = await readCurrentBytes(true); }
        catch (e) {
          setStatus('خطا در مجوز نوشتن روی فایل: ' + ((e && e.message) || e), 'err');
          return;
        }
      } else if (fallbackBuffer && fallbackBuffer.length) {
        existingBytes = fallbackBuffer;
      }

      const db = (existingBytes && existingBytes.length)
        ? new SQL.Database(existingBytes)
        : new SQL.Database();

      let inTx = false;
      try {
        ensureSchema(db);

        const [contracts, uScreens, cScreens, metrics, archived] = await Promise.all([
          OY_IDB.getAll('contracts'),
          OY_IDB.getAll('underlying_screen'),
          OY_IDB.getAll('contract_screen'),
          OY_IDB.getAll('contract_metrics'),
          OY_IDB.getAll('expired_archive'),
        ]);

        db.run('BEGIN TRANSACTION');
        inTx = true;

        const stmtC = prepareWithFallback(
          db,
          `INSERT INTO contracts (option_id, symbol, underlying, option_type, strike, expiry, multiplier, underlying_id, last_price, close_price, last_date, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(option_id) DO UPDATE SET
             symbol=excluded.symbol,
             underlying=excluded.underlying,
             option_type=excluded.option_type,
             strike=excluded.strike,
             expiry=excluded.expiry,
             multiplier=excluded.multiplier,
             underlying_id=COALESCE(excluded.underlying_id, contracts.underlying_id),
             last_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contracts.fetched_at,0) THEN COALESCE(excluded.last_price, contracts.last_price) ELSE COALESCE(contracts.last_price, excluded.last_price) END,
             close_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contracts.fetched_at,0) THEN COALESCE(excluded.close_price, contracts.close_price) ELSE COALESCE(contracts.close_price, excluded.close_price) END,
             last_date=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contracts.fetched_at,0) THEN COALESCE(excluded.last_date, contracts.last_date) ELSE COALESCE(contracts.last_date, excluded.last_date) END,
             fetched_at=MAX(COALESCE(excluded.fetched_at,0), COALESCE(contracts.fetched_at,0))`,
          'INSERT OR REPLACE INTO contracts (option_id, symbol, underlying, option_type, strike, expiry, multiplier, underlying_id, last_price, close_price, last_date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          'contracts'
        );
        for (const c of contracts) {
          stmtC.run([
            c.option_id,
            c.symbol || '',
            c.underlying || '',
            c.option_type || 'C',
            Number(c.strike) || 0,
            c.expiry || '',
            Number(c.multiplier) || 1000,
            c.underlying_id || null,
            c.last_price != null ? Number(c.last_price) || 0 : null,
            c.close_price != null ? Number(c.close_price) || 0 : null,
            c.last_date || null,
            Number(c.fetched_at || c.updated_at) || Date.now(),
          ]);
        }
        stmtC.free();
        log('Upserted contracts: ' + contracts.length);

        const stmtD = prepareWithFallback(
          db,
          `INSERT INTO daily_prices (stock_id, trade_date, open_price, high_price, low_price, close_price, last_price, volume, trade_count, trade_value, raw_json, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
           ON CONFLICT(stock_id, trade_date) DO UPDATE SET
             open_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.open_price ELSE daily_prices.open_price END,
             high_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.high_price ELSE daily_prices.high_price END,
             low_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.low_price ELSE daily_prices.low_price END,
             close_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.close_price ELSE daily_prices.close_price END,
             last_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN COALESCE(excluded.last_price, daily_prices.last_price) ELSE COALESCE(daily_prices.last_price, excluded.last_price) END,
             volume=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.volume ELSE daily_prices.volume END,
             trade_count=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.trade_count ELSE daily_prices.trade_count END,
             trade_value=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(daily_prices.fetched_at,0) THEN excluded.trade_value ELSE daily_prices.trade_value END,
             fetched_at=MAX(COALESCE(excluded.fetched_at,0), COALESCE(daily_prices.fetched_at,0))`,
          'INSERT OR REPLACE INTO daily_prices (stock_id, trade_date, open_price, high_price, low_price, close_price, last_price, volume, trade_count, trade_value, raw_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
          'daily_prices'
        );
        let writtenDaily = 0;
        await OY_IDB.iterateDailyBatches(4000, async (batch, total) => {
          for (const d of batch) {
            stmtD.run([
              d.stock_id,
              d.trade_date,
              Number(d.open_price) || 0,
              Number(d.high_price) || 0,
              Number(d.low_price) || 0,
              Number(d.close_price) || 0,
              d.last_price != null ? Number(d.last_price) || 0 : (Number(d.close_price) || 0),
              Number(d.volume) || 0,
              Math.round(Number(d.trade_count) || 0),
              Number(d.trade_value) || 0,
              Number(d.fetched_at) || 0,
            ]);
          }
          writtenDaily = total;
          setStatus('در حال نوشتن قیمت‌های روزانه در SQLite: ' + faNum(total) + ' ردیف…', '');
        });
        stmtD.free();
        log('Upserted daily_prices: ' + writtenDaily);

        const stmtU = prepareWithFallback(
          db,
          `INSERT INTO underlying_screen (underlying, underlying_id, trade_date, mean_volume, mean_trade_count, mean_trade_value, sigma_daily, liquidity_stability, volume_cv, active_days, total_days, cal_days, avg_mode, lookback_days, passed, reason, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(underlying, trade_date) DO UPDATE SET
             underlying_id=COALESCE(excluded.underlying_id, underlying_screen.underlying_id),
             mean_volume=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.mean_volume ELSE underlying_screen.mean_volume END,
             mean_trade_count=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.mean_trade_count ELSE underlying_screen.mean_trade_count END,
             mean_trade_value=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.mean_trade_value ELSE underlying_screen.mean_trade_value END,
             sigma_daily=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.sigma_daily ELSE underlying_screen.sigma_daily END,
             liquidity_stability=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.liquidity_stability ELSE underlying_screen.liquidity_stability END,
             volume_cv=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.volume_cv ELSE underlying_screen.volume_cv END,
             active_days=COALESCE(excluded.active_days, underlying_screen.active_days),
             total_days=COALESCE(excluded.total_days, underlying_screen.total_days),
             cal_days=COALESCE(excluded.cal_days, underlying_screen.cal_days),
             avg_mode=COALESCE(excluded.avg_mode, underlying_screen.avg_mode),
             lookback_days=COALESCE(excluded.lookback_days, underlying_screen.lookback_days),
             passed=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.passed ELSE underlying_screen.passed END,
             reason=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(underlying_screen.fetched_at,0) THEN excluded.reason ELSE underlying_screen.reason END,
             fetched_at=MAX(COALESCE(excluded.fetched_at,0), COALESCE(underlying_screen.fetched_at,0))`,
          'INSERT OR REPLACE INTO underlying_screen (underlying, underlying_id, trade_date, mean_volume, mean_trade_count, mean_trade_value, sigma_daily, liquidity_stability, volume_cv, active_days, total_days, cal_days, avg_mode, lookback_days, passed, reason, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          'underlying_screen'
        );
        for (const u of uScreens) {
          stmtU.run([
            u.underlying,
            u.underlying_id || null,
            u.trade_date,
            Number(u.mean_volume) || 0,
            Number(u.mean_trade_count) || 0,
            Number(u.mean_trade_value) || 0,
            Number(u.sigma_daily) || 0,
            Number(u.liquidity_stability) || 0,
            Number(u.volume_cv) || 0,
            u.active_days != null ? Math.round(Number(u.active_days)) : null,
            u.total_days != null ? Math.round(Number(u.total_days)) : null,
            u.cal_days != null ? Math.round(Number(u.cal_days)) : null,
            u.avg_mode || null,
            u.lookback_days != null ? Math.round(Number(u.lookback_days)) : null,
            Number(u.passed) ? 1 : 0,
            u.reason || '',
            Number(u.fetched_at) || Date.now(),
          ]);
        }
        stmtU.free();
        log('Upserted underlying_screen: ' + uScreens.length);

        const stmtCS = prepareWithFallback(
          db,
          `INSERT INTO contract_screen (option_id, symbol, underlying, underlying_id, option_type, expiry, strike, trade_date, mean_volume, median_volume, mean_trade_count, mean_trade_value, liquidity_stability, liquidity_score, volume_cv, mean_spread_rel, p95_spread_rel, mean_bid_vol, mean_ask_vol, sigma_price, open_interest, days_to_maturity, active_days, total_days, cal_days, avg_mode, lookback_days, last_price, is_new, passed, reason, stage, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(option_id, trade_date) DO UPDATE SET
             symbol=excluded.symbol,
             underlying=excluded.underlying,
             underlying_id=excluded.underlying_id,
             option_type=COALESCE(excluded.option_type, contract_screen.option_type),
             expiry=excluded.expiry,
             strike=excluded.strike,
             mean_volume=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.mean_volume ELSE contract_screen.mean_volume END,
             median_volume=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN COALESCE(excluded.median_volume, contract_screen.median_volume) ELSE contract_screen.median_volume END,
             mean_trade_count=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.mean_trade_count ELSE contract_screen.mean_trade_count END,
             mean_trade_value=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN COALESCE(excluded.mean_trade_value, contract_screen.mean_trade_value) ELSE contract_screen.mean_trade_value END,
             liquidity_stability=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.liquidity_stability ELSE contract_screen.liquidity_stability END,
             liquidity_score=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN COALESCE(excluded.liquidity_score, contract_screen.liquidity_score) ELSE contract_screen.liquidity_score END,
             volume_cv=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.volume_cv ELSE contract_screen.volume_cv END,
             mean_spread_rel=COALESCE(excluded.mean_spread_rel, contract_screen.mean_spread_rel),
             p95_spread_rel=COALESCE(excluded.p95_spread_rel, contract_screen.p95_spread_rel),
             mean_bid_vol=COALESCE(excluded.mean_bid_vol, contract_screen.mean_bid_vol),
             mean_ask_vol=COALESCE(excluded.mean_ask_vol, contract_screen.mean_ask_vol),
             sigma_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.sigma_price ELSE contract_screen.sigma_price END,
             open_interest=COALESCE(excluded.open_interest, contract_screen.open_interest),
             days_to_maturity=excluded.days_to_maturity,
             active_days=COALESCE(excluded.active_days, contract_screen.active_days),
             total_days=COALESCE(excluded.total_days, contract_screen.total_days),
             cal_days=COALESCE(excluded.cal_days, contract_screen.cal_days),
             avg_mode=COALESCE(excluded.avg_mode, contract_screen.avg_mode),
             lookback_days=COALESCE(excluded.lookback_days, contract_screen.lookback_days),
             last_price=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN COALESCE(excluded.last_price, contract_screen.last_price) ELSE COALESCE(contract_screen.last_price, excluded.last_price) END,
             is_new=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN COALESCE(excluded.is_new, contract_screen.is_new) ELSE COALESCE(contract_screen.is_new, excluded.is_new) END,
             passed=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.passed ELSE contract_screen.passed END,
             reason=CASE WHEN COALESCE(excluded.fetched_at,0) >= COALESCE(contract_screen.fetched_at,0) THEN excluded.reason ELSE contract_screen.reason END,
             stage=CASE WHEN contract_screen.stage='secondary' AND excluded.stage='initial' THEN contract_screen.stage ELSE excluded.stage END,
             fetched_at=MAX(COALESCE(excluded.fetched_at,0), COALESCE(contract_screen.fetched_at,0))`,
          'INSERT OR REPLACE INTO contract_screen (option_id, symbol, underlying, underlying_id, option_type, expiry, strike, trade_date, mean_volume, median_volume, mean_trade_count, mean_trade_value, liquidity_stability, liquidity_score, volume_cv, mean_spread_rel, p95_spread_rel, mean_bid_vol, mean_ask_vol, sigma_price, open_interest, days_to_maturity, active_days, total_days, cal_days, avg_mode, lookback_days, last_price, is_new, passed, reason, stage, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          'contract_screen'
        );
        for (const r of cScreens) {
          stmtCS.run([
            r.option_id,
            r.symbol || '',
            r.underlying || '',
            r.underlying_id || null,
            r.option_type || 'C',
            r.expiry || '',
            Number(r.strike) || 0,
            r.trade_date,
            Number(r.mean_volume) || 0,
            r.median_volume != null ? Number(r.median_volume) : null,
            Number(r.mean_trade_count) || 0,
            r.mean_trade_value != null ? Number(r.mean_trade_value) : null,
            Number(r.liquidity_stability) || 0,
            r.liquidity_score != null ? Number(r.liquidity_score) : null,
            Number(r.volume_cv) || 0,
            r.mean_spread_rel != null ? Number(r.mean_spread_rel) : null,
            r.p95_spread_rel != null ? Number(r.p95_spread_rel) : null,
            r.mean_bid_vol != null ? Number(r.mean_bid_vol) : null,
            r.mean_ask_vol != null ? Number(r.mean_ask_vol) : null,
            Number(r.sigma_price) || 0,
            r.open_interest != null ? Number(r.open_interest) : null,
            Math.round(Number(r.days_to_maturity) || 0),
            r.active_days != null ? Math.round(Number(r.active_days)) : null,
            r.total_days != null ? Math.round(Number(r.total_days)) : null,
            r.cal_days != null ? Math.round(Number(r.cal_days)) : null,
            r.avg_mode || null,
            r.lookback_days != null ? Math.round(Number(r.lookback_days)) : null,
            r.last_price != null ? Number(r.last_price) : null,
            r.is_new != null ? (Number(r.is_new) ? 1 : 0) : (r.reason === 'new_contract' ? 1 : 0),
            Number(r.passed) ? 1 : 0,
            r.reason || '',
            r.stage || 'initial',
            Number(r.fetched_at) || Date.now(),
          ]);
        }
        stmtCS.free();
        log('Upserted contract_screen: ' + cScreens.length);

        if (metrics.length) {
          const stmtM = prepareWithFallback(
            db,
            `INSERT INTO contract_metrics (option_id, trade_date, iv, delta, gamma, theta, vega, moneyness)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(option_id, trade_date) DO UPDATE SET
               iv=COALESCE(excluded.iv, contract_metrics.iv),
               delta=COALESCE(excluded.delta, contract_metrics.delta),
               gamma=COALESCE(excluded.gamma, contract_metrics.gamma),
               theta=COALESCE(excluded.theta, contract_metrics.theta),
               vega=COALESCE(excluded.vega, contract_metrics.vega),
               moneyness=COALESCE(excluded.moneyness, contract_metrics.moneyness)`,
            'INSERT OR REPLACE INTO contract_metrics (option_id, trade_date, iv, delta, gamma, theta, vega, moneyness) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            'contract_metrics'
          );
          for (const m of metrics) {
            stmtM.run([
              m.option_id,
              m.trade_date,
              m.iv != null ? Number(m.iv) : null,
              m.delta != null ? Number(m.delta) : null,
              m.gamma != null ? Number(m.gamma) : null,
              m.theta != null ? Number(m.theta) : null,
              m.vega != null ? Number(m.vega) : null,
              m.moneyness != null ? Number(m.moneyness) : null,
            ]);
          }
          stmtM.free();
        }

        if (archived.length) {
          const stmtA = prepareWithFallback(
            db,
            `INSERT INTO expired_archive (option_id, symbol, underlying, underlying_id, option_type, strike, expiry, multiplier, last_price, close_price, last_date, archived_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(option_id) DO UPDATE SET
               symbol=excluded.symbol,
               underlying=COALESCE(excluded.underlying, expired_archive.underlying),
               underlying_id=COALESCE(excluded.underlying_id, expired_archive.underlying_id),
               option_type=COALESCE(excluded.option_type, expired_archive.option_type),
               strike=excluded.strike,
               expiry=excluded.expiry,
               multiplier=excluded.multiplier,
               last_price=CASE WHEN excluded.last_price > 0 THEN excluded.last_price ELSE expired_archive.last_price END,
               close_price=CASE WHEN excluded.close_price > 0 THEN excluded.close_price ELSE expired_archive.close_price END,
               last_date=COALESCE(excluded.last_date, expired_archive.last_date),
               archived_at=MAX(excluded.archived_at, COALESCE(expired_archive.archived_at, 0))`,
            'INSERT OR REPLACE INTO expired_archive (option_id, symbol, underlying, underlying_id, option_type, strike, expiry, multiplier, last_price, close_price, last_date, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            'expired_archive'
          );
          for (const a of archived) {
            stmtA.run([
              a.option_id,
              a.symbol || '',
              a.underlying || '',
              a.underlying_id || '',
              a.option_type || 'C',
              Number(a.strike) || 0,
              a.expiry || '',
              Number(a.multiplier) || 1000,
              Number(a.last_price) || 0,
              Number(a.close_price) || 0,
              a.last_date || a.expiry || '',
              Number(a.archived_at) || Date.now(),
            ]);
          }
          stmtA.free();
          log('Upserted expired_archive: ' + archived.length);
        }

        db.run('COMMIT');
        inTx = false;

        setStatus('در حال نوشتن فایل خروجی…', '');
        const outBytes = db.export();
        if (currentHandle) {
          const writable = await currentHandle.createWritable();
          await writable.write(outBytes);
          await writable.close();
          log('Wrote ' + outBytes.length + ' bytes to ' + currentHandle.name);
          setStatus(
            'ذخیره مستقیم در «' + currentHandle.name + '» انجام شد (' +
            (outBytes.length / (1024 * 1024)).toFixed(2) + ' MB · قراردادها: ' +
            faNum(contracts.length) + ' · قیمت روزانه: ' + faNum(writtenDaily) + ').',
            'ok'
          );
        } else {
          const blob = new Blob([outBytes], { type: 'application/x-sqlite3' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fallbackName || 'optionyar.db';
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
          log('Downloaded ' + outBytes.length + ' bytes as ' + a.download);
          setStatus('فایل «' + a.download + '» آماده و دانلود شد (' + (outBytes.length / (1024 * 1024)).toFixed(2) + ' MB).', 'ok');
        }

        await OY_IDB.setMeta('lastSyncAt', Date.now());
        const expPolicy = await OY_IDB.getExpiredDailyPolicy();
        if (expPolicy === 'after_push') {
          const pruned = await OY_IDB.pruneExpiredDaily();
          if (pruned) log('Pruned expired daily_prices after push: ' + pruned + ' contracts');
        }
        const st = await refreshStats();
        await notifyAppUpdated(st);
      } catch (innerErr) {
        if (inTx) {
          try { db.run('ROLLBACK'); } catch (rbErr) {}
        }
        throw innerErr;
      } finally {
        db.close();
      }
    } catch (e) {
      log('PUSH ERROR: ' + (e && e.message || e));
      setStatus('خطا در ذخیره دیتابیس مشترک: ' + ((e && e.message) || e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function exportScreenCsv() {
    const [uAll, cAll, st] = await Promise.all([
      OY_IDB.getAll('underlying_screen'),
      OY_IDB.getAll('contract_screen'),
      OY_IDB.getStats(),
    ]);
    const td = st.latestScreenDate;
    if (!td) {
      setStatus('نتیجه‌ای برای خروجی CSV یافت نشد؛ ابتدا غربالگری را اجرا کنید.', 'warn');
      return;
    }
    const uRows = uAll.filter((r) => r.trade_date === td);
    const cRows = cAll.filter((r) => r.trade_date === td);
    const cols = [
      'level', 'trade_date', 'option_id', 'symbol', 'option_type', 'underlying', 'underlying_id',
      'expiry', 'strike', 'last_price', 'mean_volume', 'median_volume', 'mean_trade_count', 'mean_trade_value',
      'sigma_daily', 'sigma_price', 'liquidity_stability', 'liquidity_score', 'volume_cv',
      'active_days', 'total_days', 'cal_days', 'avg_mode', 'lookback_days',
      'mean_spread_rel', 'p95_spread_rel', 'mean_bid_vol', 'mean_ask_vol', 'open_interest',
      'days_to_maturity', 'is_new', 'passed', 'reason', 'stage',
    ];
    const escCsv = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.join(',')];
    for (const r of uRows) {
      const obj = Object.assign({ level: 'underlying' }, r);
      lines.push(cols.map((k) => escCsv(obj[k])).join(','));
    }
    for (const r of cRows) {
      const obj = Object.assign({ level: 'contract' }, r);
      lines.push(cols.map((k) => escCsv(obj[k])).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'optionyar_screen_' + td + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
    setStatus('فایل CSV با ' + faNum(uRows.length + cRows.length) + ' ردیف دانلود شد.', 'ok');
  }

  /* ---------- حالت آزمایشگاه اسکن چندروزه (optionyar-research.db) ---------- */
  function ensureResearchSchema(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS opportunities (
        opp_id TEXT PRIMARY KEY,
        strategy_id TEXT,
        strategy_name TEXT,
        dir INTEGER,
        underlying TEXT,
        expiry TEXT,
        dte_entry INTEGER,
        first_seen_at INTEGER,
        first_date TEXT,
        first_j_date TEXT,
        last_at INTEGER,
        last_date TEXT,
        spot_entry REAL,
        cost_base REAL,
        target_100_pnl REAL,
        target_kind TEXT,
        best_pnl_entry REAL,
        worst_pnl_entry REAL,
        score_entry REAL,
        margin_entry REAL,
        ret_entry REAL,
        pop_entry REAL,
        spread_entry_pct REAL,
        moneyness_pct REAL,
        entry_vol_sum REAL,
        legs_json TEXT,
        peak_pnl REAL,
        peak_pct REAL,
        peak_at INTEGER,
        peak_date TEXT,
        trough_pnl REAL,
        trough_at INTEGER,
        last_pnl REAL,
        last_pct REAL,
        total_hits_50 INTEGER,
        total_hits_100 INTEGER,
        total_hits_50_liq INTEGER,
        total_hits_100_liq INTEGER,
        total_hold_50_sec INTEGER,
        total_hold_100_sec INTEGER,
        events_count INTEGER,
        days_tracked INTEGER,
        status TEXT,
        updated_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_opp_u ON opportunities(underlying);
      CREATE INDEX IF NOT EXISTS idx_opp_first_date ON opportunities(first_date);
      CREATE TABLE IF NOT EXISTS opportunity_daily (
        opp_id TEXT NOT NULL,
        trade_date TEXT NOT NULL,
        j_date TEXT,
        underlying TEXT,
        first_pnl REAL,
        open_pct REAL,
        high_pnl REAL,
        high_pct REAL,
        high_at INTEGER,
        low_pnl REAL,
        low_pct REAL,
        close_pnl REAL,
        close_pct REAL,
        hits_50 INTEGER,
        hits_100 INTEGER,
        hits_50_liq INTEGER,
        hits_100_liq INTEGER,
        hold_50_sec INTEGER,
        hold_100_sec INTEGER,
        spot_high REAL,
        spot_low REAL,
        spot_close REAL,
        samples_count INTEGER,
        updated_at INTEGER,
        PRIMARY KEY(opp_id, trade_date)
      );
      CREATE INDEX IF NOT EXISTS idx_od_date ON opportunity_daily(trade_date);
      CREATE TABLE IF NOT EXISTS opportunity_events (
        event_id TEXT PRIMARY KEY,
        opp_id TEXT NOT NULL,
        trade_date TEXT,
        j_date TEXT,
        event_at INTEGER,
        time_str TEXT,
        event_type TEXT,
        pnl REAL,
        target_pct REAL,
        stock_price REAL,
        spread_ok INTEGER,
        note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_oe_opp ON opportunity_events(opp_id);
      CREATE INDEX IF NOT EXISTS idx_oe_date ON opportunity_events(trade_date);
    `);
  }

  function mergeLabOppRow(a, b) {
    if (!a) return b;
    if (!b) return a;
    const aPeak = Number(a.peak_pct), bPeak = Number(b.peak_pct);
    const takeBPeak = (isFinite(bPeak) && (!isFinite(aPeak) || bPeak > aPeak));
    const aTrough = Number(a.trough_pnl), bTrough = Number(b.trough_pnl);
    const takeBTrough = (isFinite(bTrough) && (!isFinite(aTrough) || bTrough < aTrough));
    const takeBLast = (Number(b.last_at) || 0) >= (Number(a.last_at) || 0);
    return Object.assign({}, a, {
      strategy_id: a.strategy_id || b.strategy_id || '',
      strategy_name: a.strategy_name || b.strategy_name || '',
      dir: Number(a.dir) || Number(b.dir) || 1,
      underlying: a.underlying || b.underlying || '',
      expiry: a.expiry || b.expiry || '',
      dte_entry: Number(a.dte_entry) || Number(b.dte_entry) || 0,
      first_seen_at: Math.min(Number(a.first_seen_at) || Infinity, Number(b.first_seen_at) || Infinity) || Date.now(),
      first_date: (!a.first_date || (b.first_date && b.first_date < a.first_date)) ? (b.first_date || a.first_date) : a.first_date,
      first_j_date: a.first_j_date || b.first_j_date || '',
      last_at: Math.max(Number(a.last_at) || 0, Number(b.last_at) || 0),
      last_date: (b.last_date || '') > (a.last_date || '') ? b.last_date : (a.last_date || ''),
      legs_json: a.legs_json || b.legs_json || '[]',
      peak_pnl: takeBPeak ? b.peak_pnl : a.peak_pnl,
      peak_pct: takeBPeak ? b.peak_pct : a.peak_pct,
      peak_at: takeBPeak ? b.peak_at : a.peak_at,
      peak_date: takeBPeak ? b.peak_date : a.peak_date,
      trough_pnl: takeBTrough ? b.trough_pnl : a.trough_pnl,
      trough_at: takeBTrough ? b.trough_at : a.trough_at,
      last_pnl: takeBLast ? b.last_pnl : a.last_pnl,
      last_pct: takeBLast ? b.last_pct : a.last_pct,
      total_hits_50: Math.max(Number(a.total_hits_50) || 0, Number(b.total_hits_50) || 0),
      total_hits_100: Math.max(Number(a.total_hits_100) || 0, Number(b.total_hits_100) || 0),
      total_hits_50_liq: Math.max(Number(a.total_hits_50_liq) || 0, Number(b.total_hits_50_liq) || 0),
      total_hits_100_liq: Math.max(Number(a.total_hits_100_liq) || 0, Number(b.total_hits_100_liq) || 0),
      total_hold_50_sec: Math.max(Number(a.total_hold_50_sec) || 0, Number(b.total_hold_50_sec) || 0),
      total_hold_100_sec: Math.max(Number(a.total_hold_100_sec) || 0, Number(b.total_hold_100_sec) || 0),
      events_count: Math.max(Number(a.events_count) || 0, Number(b.events_count) || 0),
      days_tracked: Math.max(Number(a.days_tracked) || 0, Number(b.days_tracked) || 0),
      status: (a.status === 'expired' || b.status === 'expired') ? 'expired' : (a.status || b.status || 'active'),
      updated_at: Math.max(Number(a.updated_at) || 0, Number(b.updated_at) || 0),
    });
  }

  function mergeLabDailyRow(a, b) {
    if (!a) return b;
    if (!b) return a;
    const takeBHigh = isFinite(Number(b.high_pct)) && (!isFinite(Number(a.high_pct)) || Number(b.high_pct) > Number(a.high_pct));
    const takeBLow = isFinite(Number(b.low_pct)) && (!isFinite(Number(a.low_pct)) || Number(b.low_pct) < Number(a.low_pct));
    const takeBNewer = (Number(b.updated_at) || 0) >= (Number(a.updated_at) || 0);
    return Object.assign({}, a, {
      j_date: a.j_date || b.j_date || '',
      underlying: a.underlying || b.underlying || '',
      first_pnl: a.first_pnl != null ? a.first_pnl : b.first_pnl,
      open_pct: a.open_pct != null ? a.open_pct : b.open_pct,
      high_pnl: takeBHigh ? b.high_pnl : a.high_pnl,
      high_pct: takeBHigh ? b.high_pct : a.high_pct,
      high_at: takeBHigh ? b.high_at : a.high_at,
      low_pnl: takeBLow ? b.low_pnl : a.low_pnl,
      low_pct: takeBLow ? b.low_pct : a.low_pct,
      close_pnl: takeBNewer ? b.close_pnl : a.close_pnl,
      close_pct: takeBNewer ? b.close_pct : a.close_pct,
      hits_50: Math.max(Number(a.hits_50) || 0, Number(b.hits_50) || 0),
      hits_100: Math.max(Number(a.hits_100) || 0, Number(b.hits_100) || 0),
      hits_50_liq: Math.max(Number(a.hits_50_liq) || 0, Number(b.hits_50_liq) || 0),
      hits_100_liq: Math.max(Number(a.hits_100_liq) || 0, Number(b.hits_100_liq) || 0),
      hold_50_sec: Math.max(Number(a.hold_50_sec) || 0, Number(b.hold_50_sec) || 0),
      hold_100_sec: Math.max(Number(a.hold_100_sec) || 0, Number(b.hold_100_sec) || 0),
      spot_high: Math.max(Number(a.spot_high) || 0, Number(b.spot_high) || 0),
      spot_low: (Number(a.spot_low) > 0 && Number(b.spot_low) > 0) ? Math.min(Number(a.spot_low), Number(b.spot_low)) : (Number(a.spot_low) || Number(b.spot_low) || 0),
      spot_close: takeBNewer ? (b.spot_close || a.spot_close) : (a.spot_close || b.spot_close),
      samples_count: Math.max(Number(a.samples_count) || 0, Number(b.samples_count) || 0),
      updated_at: Math.max(Number(a.updated_at) || 0, Number(b.updated_at) || 0),
    });
  }

  async function pullResearchFromSqlite() {
    if (busy) return;
    if (!SQL) { setStatus('موتور SQLite هنوز آماده نیست.', 'warn'); return; }
    setBusy(true);
    setStatus('در حال خواندن optionyar-research.db و ادغام در آزمایشگاه مرورگر…', '');
    try {
      let bytes = await readCurrentBytes(false);
      if (!bytes || !bytes.length) {
        await pickExistingFile();
        bytes = await readCurrentBytes(false);
      }
      if (!bytes || !bytes.length) {
        setStatus('فایل معتبری انتخاب نشد یا خالی است.', 'warn');
        return;
      }
      const db = new SQL.Database(bytes);
      try {
        const cur = await OY_IDB.getAllLab();
        const oppMap = new Map();
        for (const o of (cur.opps || [])) oppMap.set(String(o.opp_id), o);
        const dailyMap = new Map();
        for (const d of (cur.daily || [])) dailyMap.set(d.opp_id + '|' + d.trade_date, d);
        const evMap = new Map();
        for (const e of (cur.events || [])) evMap.set(String(e.event_id), e);

        const oppsOut = [];
        if (tableExists(db, 'opportunities')) {
          const rows = queryObjects(db, 'SELECT * FROM opportunities');
          for (const r of rows) {
            if (!r.opp_id) continue;
            const id = String(r.opp_id);
            const merged = mergeLabOppRow(oppMap.get(id), Object.assign({}, r, { opp_id: id }));
            oppMap.set(id, merged);
            oppsOut.push(merged);
          }
        }
        const dailyOut = [];
        if (tableExists(db, 'opportunity_daily')) {
          const rows = queryObjects(db, 'SELECT * FROM opportunity_daily');
          for (const r of rows) {
            if (!r.opp_id || !r.trade_date) continue;
            const key = r.opp_id + '|' + r.trade_date;
            const merged = mergeLabDailyRow(dailyMap.get(key), Object.assign({}, r, { opp_id: String(r.opp_id), trade_date: String(r.trade_date) }));
            dailyMap.set(key, merged);
            dailyOut.push(merged);
          }
        }
        const eventsOut = [];
        if (tableExists(db, 'opportunity_events')) {
          const rows = queryObjects(db, 'SELECT * FROM opportunity_events');
          for (const r of rows) {
            if (!r.event_id || !r.opp_id) continue;
            const eid = String(r.event_id);
            if (!evMap.has(eid)) {
              const ev = Object.assign({}, r, { event_id: eid, opp_id: String(r.opp_id) });
              evMap.set(eid, ev);
              eventsOut.push(ev);
            }
          }
        }

        await OY_IDB.putLabBatch({ opps: oppsOut, daily: dailyOut, events: eventsOut });
        await OY_IDB.setMeta('lastLabSyncAt', Date.now());
        const st = await refreshStats();
        await notifyAppUpdated(st);
        setStatus(
          'خواندن از optionyar-research.db انجام شد: ' +
          faNum(oppsOut.length) + ' موقعیت، ' +
          faNum(dailyOut.length) + ' خلاصه روزانه و ' +
          faNum(eventsOut.length) + ' رویداد جدید.',
          'ok'
        );
        log('Pulled research DB: opps=' + oppsOut.length + ', daily=' + dailyOut.length + ', events=' + eventsOut.length);
      } finally {
        db.close();
      }
    } catch (e) {
      log('RESEARCH PULL ERROR: ' + ((e && e.message) || e));
      setStatus('خطا در خواندن optionyar-research.db: ' + ((e && e.message) || e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function pushResearchToSqlite() {
    if (busy) return;
    if (!SQL) { setStatus('موتور SQLite هنوز آماده نیست.', 'warn'); return; }
    setBusy(true);
    setStatus('در حال ذخیره داده‌های آزمایشگاه در optionyar-research.db…', '');
    try {
      let existingBytes = null;
      if (currentHandle) {
        try { existingBytes = await readCurrentBytes(true); }
        catch (e) {
          setStatus('خطا در مجوز نوشتن روی فایل: ' + ((e && e.message) || e), 'err');
          return;
        }
      } else if (fallbackBuffer && fallbackBuffer.length) {
        existingBytes = fallbackBuffer;
      }
      const db = (existingBytes && existingBytes.length) ? new SQL.Database(existingBytes) : new SQL.Database();
      let inTx = false;
      try {
        ensureResearchSchema(db);
        const cur = await OY_IDB.getAllLab();
        const opps = cur.opps || [], daily = cur.daily || [], events = cur.events || [];
        db.run('BEGIN TRANSACTION');
        inTx = true;

        const stmtO = prepareWithFallback(
          db,
          `INSERT INTO opportunities (
            opp_id, strategy_id, strategy_name, dir, underlying, expiry, dte_entry,
            first_seen_at, first_date, first_j_date, last_at, last_date,
            spot_entry, cost_base, target_100_pnl, target_kind, best_pnl_entry, worst_pnl_entry,
            score_entry, margin_entry, ret_entry, pop_entry, spread_entry_pct, moneyness_pct, entry_vol_sum, legs_json,
            peak_pnl, peak_pct, peak_at, peak_date, trough_pnl, trough_at, last_pnl, last_pct,
            total_hits_50, total_hits_100, total_hits_50_liq, total_hits_100_liq, total_hold_50_sec, total_hold_100_sec,
            events_count, days_tracked, status, updated_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(opp_id) DO UPDATE SET
            last_at=MAX(COALESCE(opportunities.last_at,0), COALESCE(excluded.last_at,0)),
            last_date=CASE WHEN COALESCE(excluded.last_date,'') >= COALESCE(opportunities.last_date,'') THEN excluded.last_date ELSE opportunities.last_date END,
            peak_pnl=CASE WHEN COALESCE(excluded.peak_pct,-1e9) >= COALESCE(opportunities.peak_pct,-1e9) THEN excluded.peak_pnl ELSE opportunities.peak_pnl END,
            peak_pct=CASE WHEN COALESCE(excluded.peak_pct,-1e9) >= COALESCE(opportunities.peak_pct,-1e9) THEN excluded.peak_pct ELSE opportunities.peak_pct END,
            peak_at=CASE WHEN COALESCE(excluded.peak_pct,-1e9) >= COALESCE(opportunities.peak_pct,-1e9) THEN excluded.peak_at ELSE opportunities.peak_at END,
            peak_date=CASE WHEN COALESCE(excluded.peak_pct,-1e9) >= COALESCE(opportunities.peak_pct,-1e9) THEN excluded.peak_date ELSE opportunities.peak_date END,
            trough_pnl=CASE WHEN COALESCE(excluded.trough_pnl,1e18) <= COALESCE(opportunities.trough_pnl,1e18) THEN excluded.trough_pnl ELSE opportunities.trough_pnl END,
            trough_at=CASE WHEN COALESCE(excluded.trough_pnl,1e18) <= COALESCE(opportunities.trough_pnl,1e18) THEN excluded.trough_at ELSE opportunities.trough_at END,
            last_pnl=CASE WHEN COALESCE(excluded.last_at,0) >= COALESCE(opportunities.last_at,0) THEN excluded.last_pnl ELSE opportunities.last_pnl END,
            last_pct=CASE WHEN COALESCE(excluded.last_at,0) >= COALESCE(opportunities.last_at,0) THEN excluded.last_pct ELSE opportunities.last_pct END,
            total_hits_50=MAX(COALESCE(opportunities.total_hits_50,0), COALESCE(excluded.total_hits_50,0)),
            total_hits_100=MAX(COALESCE(opportunities.total_hits_100,0), COALESCE(excluded.total_hits_100,0)),
            total_hits_50_liq=MAX(COALESCE(opportunities.total_hits_50_liq,0), COALESCE(excluded.total_hits_50_liq,0)),
            total_hits_100_liq=MAX(COALESCE(opportunities.total_hits_100_liq,0), COALESCE(excluded.total_hits_100_liq,0)),
            total_hold_50_sec=MAX(COALESCE(opportunities.total_hold_50_sec,0), COALESCE(excluded.total_hold_50_sec,0)),
            total_hold_100_sec=MAX(COALESCE(opportunities.total_hold_100_sec,0), COALESCE(excluded.total_hold_100_sec,0)),
            events_count=MAX(COALESCE(opportunities.events_count,0), COALESCE(excluded.events_count,0)),
            days_tracked=MAX(COALESCE(opportunities.days_tracked,0), COALESCE(excluded.days_tracked,0)),
            status=CASE WHEN opportunities.status='expired' OR excluded.status='expired' THEN 'expired' ELSE excluded.status END,
            updated_at=MAX(COALESCE(opportunities.updated_at,0), COALESCE(excluded.updated_at,0))`,
          'INSERT OR REPLACE INTO opportunities (opp_id, strategy_id, strategy_name, dir, underlying, expiry, dte_entry, first_seen_at, first_date, first_j_date, last_at, last_date, spot_entry, cost_base, target_100_pnl, target_kind, best_pnl_entry, worst_pnl_entry, score_entry, margin_entry, ret_entry, pop_entry, spread_entry_pct, moneyness_pct, entry_vol_sum, legs_json, peak_pnl, peak_pct, peak_at, peak_date, trough_pnl, trough_at, last_pnl, last_pct, total_hits_50, total_hits_100, total_hits_50_liq, total_hits_100_liq, total_hold_50_sec, total_hold_100_sec, events_count, days_tracked, status, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          'opportunities'
        );
        for (const o of opps) {
          stmtO.run([
            o.opp_id, o.strategy_id || '', o.strategy_name || '', Number(o.dir) || 1,
            o.underlying || '', o.expiry || '', Number(o.dte_entry) || 0,
            Number(o.first_seen_at) || 0, o.first_date || '', o.first_j_date || '',
            Number(o.last_at) || 0, o.last_date || '',
            o.spot_entry != null ? Number(o.spot_entry) : null,
            o.cost_base != null ? Number(o.cost_base) : null,
            o.target_100_pnl != null ? Number(o.target_100_pnl) : null,
            o.target_kind || '',
            o.best_pnl_entry != null ? Number(o.best_pnl_entry) : null,
            o.worst_pnl_entry != null ? Number(o.worst_pnl_entry) : null,
            o.score_entry != null ? Number(o.score_entry) : null,
            o.margin_entry != null ? Number(o.margin_entry) : null,
            o.ret_entry != null ? Number(o.ret_entry) : null,
            o.pop_entry != null ? Number(o.pop_entry) : null,
            o.spread_entry_pct != null ? Number(o.spread_entry_pct) : null,
            o.moneyness_pct != null ? Number(o.moneyness_pct) : null,
            o.entry_vol_sum != null ? Number(o.entry_vol_sum) : null,
            o.legs_json || '[]',
            o.peak_pnl != null ? Number(o.peak_pnl) : null,
            o.peak_pct != null ? Number(o.peak_pct) : null,
            o.peak_at != null ? Number(o.peak_at) : null,
            o.peak_date || '',
            o.trough_pnl != null ? Number(o.trough_pnl) : null,
            o.trough_at != null ? Number(o.trough_at) : null,
            o.last_pnl != null ? Number(o.last_pnl) : null,
            o.last_pct != null ? Number(o.last_pct) : null,
            Number(o.total_hits_50) || 0,
            Number(o.total_hits_100) || 0,
            Number(o.total_hits_50_liq) || 0,
            Number(o.total_hits_100_liq) || 0,
            Number(o.total_hold_50_sec) || 0,
            Number(o.total_hold_100_sec) || 0,
            Number(o.events_count) || 0,
            Number(o.days_tracked) || 0,
            o.status || 'active',
            Number(o.updated_at) || Date.now(),
          ]);
        }
        stmtO.free();

        const stmtD = prepareWithFallback(
          db,
          `INSERT INTO opportunity_daily (
            opp_id, trade_date, j_date, underlying, first_pnl, open_pct, high_pnl, high_pct, high_at,
            low_pnl, low_pct, close_pnl, close_pct, hits_50, hits_100, hits_50_liq, hits_100_liq,
            hold_50_sec, hold_100_sec, spot_high, spot_low, spot_close, samples_count, updated_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(opp_id, trade_date) DO UPDATE SET
            high_pnl=CASE WHEN COALESCE(excluded.high_pct,-1e9) >= COALESCE(opportunity_daily.high_pct,-1e9) THEN excluded.high_pnl ELSE opportunity_daily.high_pnl END,
            high_pct=CASE WHEN COALESCE(excluded.high_pct,-1e9) >= COALESCE(opportunity_daily.high_pct,-1e9) THEN excluded.high_pct ELSE opportunity_daily.high_pct END,
            high_at=CASE WHEN COALESCE(excluded.high_pct,-1e9) >= COALESCE(opportunity_daily.high_pct,-1e9) THEN excluded.high_at ELSE opportunity_daily.high_at END,
            low_pnl=CASE WHEN COALESCE(excluded.low_pct,1e9) <= COALESCE(opportunity_daily.low_pct,1e9) THEN excluded.low_pnl ELSE opportunity_daily.low_pnl END,
            low_pct=CASE WHEN COALESCE(excluded.low_pct,1e9) <= COALESCE(opportunity_daily.low_pct,1e9) THEN excluded.low_pct ELSE opportunity_daily.low_pct END,
            close_pnl=CASE WHEN COALESCE(excluded.updated_at,0) >= COALESCE(opportunity_daily.updated_at,0) THEN excluded.close_pnl ELSE opportunity_daily.close_pnl END,
            close_pct=CASE WHEN COALESCE(excluded.updated_at,0) >= COALESCE(opportunity_daily.updated_at,0) THEN excluded.close_pct ELSE opportunity_daily.close_pct END,
            hits_50=MAX(COALESCE(opportunity_daily.hits_50,0), COALESCE(excluded.hits_50,0)),
            hits_100=MAX(COALESCE(opportunity_daily.hits_100,0), COALESCE(excluded.hits_100,0)),
            hits_50_liq=MAX(COALESCE(opportunity_daily.hits_50_liq,0), COALESCE(excluded.hits_50_liq,0)),
            hits_100_liq=MAX(COALESCE(opportunity_daily.hits_100_liq,0), COALESCE(excluded.hits_100_liq,0)),
            hold_50_sec=MAX(COALESCE(opportunity_daily.hold_50_sec,0), COALESCE(excluded.hold_50_sec,0)),
            hold_100_sec=MAX(COALESCE(opportunity_daily.hold_100_sec,0), COALESCE(excluded.hold_100_sec,0)),
            spot_high=MAX(COALESCE(opportunity_daily.spot_high,0), COALESCE(excluded.spot_high,0)),
            spot_low=CASE WHEN COALESCE(excluded.spot_low,0)>0 AND (COALESCE(opportunity_daily.spot_low,0)=0 OR excluded.spot_low<opportunity_daily.spot_low) THEN excluded.spot_low ELSE opportunity_daily.spot_low END,
            spot_close=CASE WHEN COALESCE(excluded.updated_at,0) >= COALESCE(opportunity_daily.updated_at,0) THEN excluded.spot_close ELSE opportunity_daily.spot_close END,
            samples_count=MAX(COALESCE(opportunity_daily.samples_count,0), COALESCE(excluded.samples_count,0)),
            updated_at=MAX(COALESCE(opportunity_daily.updated_at,0), COALESCE(excluded.updated_at,0))`,
          'INSERT OR REPLACE INTO opportunity_daily (opp_id, trade_date, j_date, underlying, first_pnl, open_pct, high_pnl, high_pct, high_at, low_pnl, low_pct, close_pnl, close_pct, hits_50, hits_100, hits_50_liq, hits_100_liq, hold_50_sec, hold_100_sec, spot_high, spot_low, spot_close, samples_count, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          'opportunity_daily'
        );
        for (const d of daily) {
          stmtD.run([
            d.opp_id, d.trade_date, d.j_date || '', d.underlying || '',
            d.first_pnl != null ? Number(d.first_pnl) : null,
            d.open_pct != null ? Number(d.open_pct) : null,
            d.high_pnl != null ? Number(d.high_pnl) : null,
            d.high_pct != null ? Number(d.high_pct) : null,
            d.high_at != null ? Number(d.high_at) : null,
            d.low_pnl != null ? Number(d.low_pnl) : null,
            d.low_pct != null ? Number(d.low_pct) : null,
            d.close_pnl != null ? Number(d.close_pnl) : null,
            d.close_pct != null ? Number(d.close_pct) : null,
            Number(d.hits_50) || 0,
            Number(d.hits_100) || 0,
            Number(d.hits_50_liq) || 0,
            Number(d.hits_100_liq) || 0,
            Number(d.hold_50_sec) || 0,
            Number(d.hold_100_sec) || 0,
            d.spot_high != null ? Number(d.spot_high) : null,
            d.spot_low != null ? Number(d.spot_low) : null,
            d.spot_close != null ? Number(d.spot_close) : null,
            Number(d.samples_count) || 0,
            Number(d.updated_at) || Date.now(),
          ]);
        }
        stmtD.free();

        const stmtE = prepareWithFallback(
          db,
          `INSERT INTO opportunity_events (event_id, opp_id, trade_date, j_date, event_at, time_str, event_type, pnl, target_pct, stock_price, spread_ok, note)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(event_id) DO NOTHING`,
          'INSERT OR IGNORE INTO opportunity_events (event_id, opp_id, trade_date, j_date, event_at, time_str, event_type, pnl, target_pct, stock_price, spread_ok, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          'opportunity_events'
        );
        for (const ev of events) {
          stmtE.run([
            ev.event_id, ev.opp_id, ev.trade_date || '', ev.j_date || '',
            Number(ev.event_at) || 0, ev.time_str || '', ev.event_type || '',
            ev.pnl != null ? Number(ev.pnl) : null,
            ev.target_pct != null ? Number(ev.target_pct) : null,
            ev.stock_price != null ? Number(ev.stock_price) : null,
            ev.spread_ok ? 1 : 0,
            ev.note || '',
          ]);
        }
        stmtE.free();

        db.run('COMMIT');
        inTx = false;
        setStatus('در حال نوشتن فایل optionyar-research.db…', '');
        const outBytes = db.export();
        if (currentHandle) {
          const writable = await currentHandle.createWritable();
          await writable.write(outBytes);
          await writable.close();
          log('Wrote research SQLite (' + outBytes.length + ' bytes) to ' + currentHandle.name);
          setStatus('ذخیره در «' + currentHandle.name + '» انجام شد (' + faNum(opps.length) + ' موقعیت · ' + faNum(daily.length) + ' روز · ' + faNum(events.length) + ' رویداد).', 'ok');
        } else {
          const blob = new Blob([outBytes], { type: 'application/x-sqlite3' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fallbackName || DEFAULT_DB_NAME;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
          log('Downloaded research SQLite: ' + a.download);
          setStatus('فایل «' + a.download + '» آماده و دانلود شد (' + (outBytes.length / 1024).toFixed(1) + ' KB).', 'ok');
        }
        await OY_IDB.setMeta('lastLabSyncAt', Date.now());
        const st = await refreshStats();
        await notifyAppUpdated(st);
      } catch (innerErr) {
        if (inTx) { try { db.run('ROLLBACK'); } catch (rbErr) {} }
        throw innerErr;
      } finally {
        db.close();
      }
    } catch (e) {
      log('RESEARCH PUSH ERROR: ' + ((e && e.message) || e));
      setStatus('خطا در ذخیره optionyar-research.db: ' + ((e && e.message) || e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function exportResearchCsv() {
    const cur = await OY_IDB.getAllLab();
    const opps = cur.opps || [];
    if (!opps.length) {
      setStatus('داده‌ای در آزمایشگاه برای خروجی CSV وجود ندارد.', 'warn');
      return;
    }
    const cols = [
      'opp_id', 'strategy_id', 'strategy_name', 'dir', 'underlying', 'expiry', 'dte_entry',
      'first_j_date', 'first_date', 'last_date', 'spot_entry', 'cost_base', 'target_100_pnl', 'target_kind',
      'score_entry', 'margin_entry', 'ret_entry', 'pop_entry', 'spread_entry_pct', 'moneyness_pct', 'entry_vol_sum',
      'peak_pnl', 'peak_pct', 'last_pnl', 'last_pct',
      'total_hits_50', 'total_hits_100', 'total_hits_50_liq', 'total_hits_100_liq',
      'total_hold_50_sec', 'total_hold_100_sec', 'days_tracked', 'events_count', 'status'
    ];
    const escCsv = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.join(',')].concat(opps.map((r) => cols.map((k) => escCsv(r[k])).join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'optionyar_research_opps_' + OY_IDB.todayIso() + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
    setStatus('فایل CSV با ' + faNum(opps.length) + ' موقعیت آزمایشگاهی دانلود شد.', 'ok');
  }

  function configureResearchUi() {
    if (!IS_RESEARCH) return;
    document.title = 'همگام‌سازی آزمایشگاه اسکن | اپشن‌یار (optionyar-research.db)';
    $('pageTitle').innerHTML = 'همگام‌سازی آزمایشگاه اسکن چندروزه (<span dir="ltr">optionyar-research.db</span>)';
    $('pageSub').textContent = 'این پایگاه‌داده کاملاً مستقل از optionyar.db بوده و تاریخچه‌ی شکار، عبور از ۵۰٪/۱۰۰٪ تارگت و عملکرد روزانه‌ی استراتژی‌ها را نگه‌داری می‌کند.';
    $('k1Lbl').textContent = 'موقعیت‌های شکارشده';
    $('k2Lbl').textContent = 'نمادهای پایه';
    $('k3Lbl').textContent = 'خلاصه‌های روزانه';
    $('k4Lbl').textContent = 'رویدادهای تارگت';
    $('k5Lbl').textContent = 'اتصال SQLite';
    $('fileHeading').innerHTML = 'فایل دیتابیس آزمایشگاه (<span dir="ltr">optionyar-research.db</span>)';
    $('btnPick').textContent = '📂 انتخاب فایل optionyar-research.db';
    $('btnCreate').textContent = '🆕 ساخت فایل جدید optionyar-research.db';
    $('fileNote').textContent = 'داده‌های آزمایشگاه اسکن در این فایل جداگانه (optionyar-research.db) ذخیره می‌شوند تا optionyar.db سبک بماند و تاریخچه‌ی چندین روز و چند ماه بدون محدودیت نگه‌داری شود.';
    $('btnPull').textContent = '⬇ خواندن و ادغام از optionyar-research.db ➔ مرورگر';
    $('btnPush').textContent = '⬆ ذخیره و همگام‌سازی مرورگر ➔ optionyar-research.db';
    $('btnCsv').textContent = '💾 خروجی CSV آزمایشگاه';
    if ($('expPolicyWrap')) $('expPolicyWrap').hidden = true;
  }

  async function init() {
    configureResearchUi();
    const selPol = $('selExpPolicy');
    if (selPol && !IS_RESEARCH) {
      try {
        selPol.value = await OY_IDB.getExpiredDailyPolicy();
      } catch (e) {}
      selPol.addEventListener('change', async () => {
        const val = selPol.value;
        try {
          await OY_IDB.setMeta('expiredDailyPolicy', val);
          await OY_IDB.setMeta('keepExpiredHistory', val === 'keep');
          await refreshStats();
          const msg = val === 'keep'
            ? 'سیاست منقضی‌ها: نگهداری همیشگی سابقه روزانه‌ی قراردادهای سررسیدشده در مرورگر.'
            : (val === 'delete'
              ? 'سیاست منقضی‌ها: حذف فوری سابقه روزانه پس از بایگانی (در بایگانی بعدی اعمال می‌شود).'
              : 'سیاست منقضی‌ها: حذف سابقه روزانه منقضی‌ها پس از اولین ذخیره (Push) در SQLite.');
          setStatus(msg, 'ok');
        } catch (e) {}
      });
    }
    $('btnPick').addEventListener('click', pickExistingFile);
    $('btnCreate').addEventListener('click', createNewFile);
    $('btnPull').addEventListener('click', IS_RESEARCH ? pullResearchFromSqlite : pullFromSqlite);
    $('btnPush').addEventListener('click', IS_RESEARCH ? pushResearchToSqlite : pushToSqlite);
    $('btnCsv').addEventListener('click', IS_RESEARCH ? exportResearchCsv : exportScreenCsv);
    $('btnRefresh').addEventListener('click', refreshStats);
    $('fileInput').addEventListener('change', async (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      currentHandle = null;
      fallbackBuffer = new Uint8Array(await f.arrayBuffer());
      fallbackName = f.name;
      updateFileLabel();
      setStatus('فایل «' + f.name + '» در حافظه بارگذاری شد.', 'ok');
      ev.target.value = '';
    });

    await loadSavedHandle();
    await refreshStats();

    try {
      SQL = await window.initSqlJs({
        locateFile: () => chrome.runtime.getURL('sql-wasm.wasm'),
      });
      $('sqlBadge').textContent = 'SQLite آماده ✓';
      $('sqlBadge').style.background = '#f0fdf4';
      $('sqlBadge').style.color = '#15803d';
      $('sqlBadge').style.borderColor = '#bbf7d0';
    } catch (e) {
      $('sqlBadge').textContent = 'خطا در بارگذاری SQLite';
      setStatus('خطا در بارگذاری sql-wasm.wasm: ' + ((e && e.message) || e), 'err');
    }
  }

  init();
})();
