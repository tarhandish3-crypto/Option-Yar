// idb.js — لایه‌ی مشترک IndexedDB برای Service Worker و صفحه‌ی همگام‌سازی optionyar.db
(function (root) {
  'use strict';

  const DB_NAME = 'optionyar-idb-v1';
  const DB_VER = 3;
  let _dbPromise = null;

  function openDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains('contracts')) {
          const s = db.createObjectStore('contracts', { keyPath: 'option_id' });
          s.createIndex('underlying', 'underlying', { unique: false });
          s.createIndex('underlying_id', 'underlying_id', { unique: false });
          s.createIndex('expiry', 'expiry', { unique: false });
          s.createIndex('option_type', 'option_type', { unique: false });
        }
        if (!db.objectStoreNames.contains('daily_prices')) {
          const s = db.createObjectStore('daily_prices', { keyPath: ['stock_id', 'trade_date'] });
          s.createIndex('stock_id', 'stock_id', { unique: false });
          s.createIndex('trade_date', 'trade_date', { unique: false });
        }
        if (!db.objectStoreNames.contains('underlying_screen')) {
          const s = db.createObjectStore('underlying_screen', { keyPath: ['underlying', 'trade_date'] });
          s.createIndex('trade_date', 'trade_date', { unique: false });
        }
        if (!db.objectStoreNames.contains('contract_screen')) {
          const s = db.createObjectStore('contract_screen', { keyPath: ['option_id', 'trade_date'] });
          s.createIndex('trade_date', 'trade_date', { unique: false });
          s.createIndex('underlying', 'underlying', { unique: false });
        }
        if (!db.objectStoreNames.contains('contract_metrics')) {
          const s = db.createObjectStore('contract_metrics', { keyPath: ['option_id', 'trade_date'] });
          s.createIndex('trade_date', 'trade_date', { unique: false });
        }
        if (!db.objectStoreNames.contains('handles')) {
          db.createObjectStore('handles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('expired_archive')) {
          const s = db.createObjectStore('expired_archive', { keyPath: 'option_id' });
          s.createIndex('symbol', 'symbol', { unique: false });
          s.createIndex('underlying', 'underlying', { unique: false });
          s.createIndex('expiry', 'expiry', { unique: false });
        }
        if (!db.objectStoreNames.contains('lab_opps')) {
          const s = db.createObjectStore('lab_opps', { keyPath: 'opp_id' });
          s.createIndex('underlying', 'underlying', { unique: false });
          s.createIndex('strategy_id', 'strategy_id', { unique: false });
          s.createIndex('first_date', 'first_date', { unique: false });
          s.createIndex('status', 'status', { unique: false });
        }
        if (!db.objectStoreNames.contains('lab_daily')) {
          const s = db.createObjectStore('lab_daily', { keyPath: ['opp_id', 'trade_date'] });
          s.createIndex('opp_id', 'opp_id', { unique: false });
          s.createIndex('trade_date', 'trade_date', { unique: false });
        }
        if (!db.objectStoreNames.contains('lab_events')) {
          const s = db.createObjectStore('lab_events', { keyPath: 'event_id' });
          s.createIndex('opp_id', 'opp_id', { unique: false });
          s.createIndex('trade_date', 'trade_date', { unique: false });
          s.createIndex('event_type', 'event_type', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          _dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        reject(req.error || new Error('IDB_OPEN_ERROR'));
      };
    });
    return _dbPromise;
  }

  function cleanDate(val) {
    if (val == null) return '';
    const s = String(val).trim().replace(/\//g, '-');
    if (/^\d{8}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    return s;
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function idbReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IDB_REQ_ERROR'));
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('IDB_TX_ABORT'));
      tx.onerror = () => reject(tx.error || new Error('IDB_TX_ERROR'));
    });
  }

  async function putMany(storeName, items) {
    if (!Array.isArray(items) || !items.length) return 0;
    const db = await openDb();
    const CHUNK = 2000;
    let written = 0;
    for (let i = 0; i < items.length; i += CHUNK) {
      const slice = items.slice(i, i + CHUNK);
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (let j = 0; j < slice.length; j++) {
        store.put(slice[j]);
      }
      await txDone(tx);
      written += slice.length;
    }
    return written;
  }

  async function putOne(storeName, item) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    await txDone(tx);
  }

  async function getOne(storeName, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readonly');
    return idbReq(tx.objectStore(storeName).get(key));
  }

  async function deleteOne(storeName, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await txDone(tx);
  }

  async function deleteKeysMany(storeName, keys) {
    if (!Array.isArray(keys) || !keys.length) return 0;
    const db = await openDb();
    const CHUNK = 2000;
    let deleted = 0;
    for (let i = 0; i < keys.length; i += CHUNK) {
      const slice = keys.slice(i, i + CHUNK);
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (let j = 0; j < slice.length; j++) {
        store.delete(slice[j]);
      }
      await txDone(tx);
      deleted += slice.length;
    }
    return deleted;
  }

  async function getAll(storeName) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readonly');
    return idbReq(tx.objectStore(storeName).getAll());
  }

  async function countStore(storeName) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readonly');
    return idbReq(tx.objectStore(storeName).count());
  }

  async function getByIndex(storeName, indexName, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readonly');
    return idbReq(tx.objectStore(storeName).index(indexName).getAll(key));
  }

  async function getDailyForStock(stockId) {
    const sid = String(stockId || '');
    if (!sid) return [];
    const db = await openDb();
    const tx = db.transaction('daily_prices', 'readonly');
    const range = IDBKeyRange.bound([sid, ''], [sid, '\uffff']);
    return idbReq(tx.objectStore('daily_prices').getAll(range));
  }

  async function getLastDailyRow(stockId) {
    const sid = String(stockId || '');
    if (!sid) return null;
    const db = await openDb();
    const tx = db.transaction('daily_prices', 'readonly');
    const range = IDBKeyRange.bound([sid, ''], [sid, '\uffff']);
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('daily_prices').openCursor(range, 'prev');
      req.onsuccess = () => {
        const cur = req.result;
        resolve(cur && cur.value ? cur.value : null);
      };
      req.onerror = () => reject(req.error || new Error('IDB_CURSOR_ERROR'));
    });
  }

  async function getLastDailyDate(stockId) {
    const row = await getLastDailyRow(stockId);
    return row && row.trade_date ? row.trade_date : '';
  }

  async function deleteDailyForStock(stockId) {
    const sid = String(stockId || '');
    if (!sid) return 0;
    const db = await openDb();
    const tx = db.transaction('daily_prices', 'readwrite');
    const range = IDBKeyRange.bound([sid, ''], [sid, '\uffff']);
    tx.objectStore('daily_prices').delete(range);
    await txDone(tx);
    return 1;
  }

  async function iterateDailyBatches(batchSize, onBatch) {
    const db = await openDb();
    const size = Math.max(500, batchSize || 4000);
    let lastKey = null;
    let total = 0;
    while (true) {
      const tx = db.transaction('daily_prices', 'readonly');
      const store = tx.objectStore('daily_prices');
      const range = lastKey ? IDBKeyRange.lowerBound(lastKey, true) : undefined;
      const batch = await new Promise((resolve, reject) => {
        const rows = [];
        const req = store.openCursor(range);
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) { resolve(rows); return; }
          rows.push(cur.value);
          lastKey = cur.key;
          if (rows.length >= size) { resolve(rows); return; }
          cur.continue();
        };
        req.onerror = () => reject(req.error || new Error('IDB_ITER_ERROR'));
      });
      if (!batch.length) break;
      total += batch.length;
      await onBatch(batch, total);
      if (batch.length < size) break;
    }
    return total;
  }

  async function getMeta(key) {
    const row = await getOne('meta', key);
    return row ? row.value : null;
  }

  async function setMeta(key, value) {
    await putOne('meta', { key, value, updated_at: Date.now() });
  }

  async function archiveExpired() {
    const today = todayIso();
    const [contracts, existingArchive, uScreens] = await Promise.all([
      getAll('contracts'),
      getAll('expired_archive'),
      getAll('underlying_screen'),
    ]);

    const underlyingIds = new Set();
    for (const c of contracts) {
      if (c.underlying_id) underlyingIds.add(String(c.underlying_id));
    }
    for (const a of existingArchive) {
      if (a.underlying_id) underlyingIds.add(String(a.underlying_id));
    }
    for (const u of uScreens) {
      if (u.underlying_id) underlyingIds.add(String(u.underlying_id));
    }

    const archMap = new Map();
    for (const a of existingArchive) archMap.set(String(a.option_id), a);

    const toArchive = [];
    const expiredIds = [];
    for (const c of contracts) {
      const oid = String(c.option_id || '');
      if (!oid || !c.expiry || c.expiry >= today) continue;
      expiredIds.push(oid);

      const prev = archMap.get(oid);
      let lastPrice = Number(c.last_price) || (prev ? Number(prev.last_price) || 0 : 0);
      let closePrice = Number(c.close_price) || (prev ? Number(prev.close_price) || 0 : 0);
      let lastDate = c.last_date || (prev ? prev.last_date || '' : '');

      if (!(lastPrice > 0) || !(closePrice > 0)) {
        try {
          const lastRow = await getLastDailyRow(oid);
          if (lastRow) {
            if (!(lastPrice > 0)) lastPrice = Number(lastRow.last_price) || Number(lastRow.close_price) || 0;
            if (!(closePrice > 0)) closePrice = Number(lastRow.close_price) || Number(lastRow.last_price) || 0;
            if (!lastDate && lastRow.trade_date) lastDate = lastRow.trade_date;
          }
        } catch (e) {}
      }

      toArchive.push({
        option_id: oid,
        symbol: String(c.symbol || (prev && prev.symbol) || ''),
        underlying: String(c.underlying || (prev && prev.underlying) || ''),
        underlying_id: String(c.underlying_id || (prev && prev.underlying_id) || ''),
        option_type: (c.option_type === 'P' || (prev && prev.option_type === 'P')) ? 'P' : 'C',
        strike: Number(c.strike) || (prev ? Number(prev.strike) || 0 : 0),
        expiry: String(c.expiry),
        multiplier: Number(c.multiplier) || (prev ? Number(prev.multiplier) || 1000 : 1000),
        last_price: lastPrice,
        close_price: closePrice,
        last_date: lastDate || String(c.expiry),
        archived_at: Date.now(),
      });
    }

    const policy = await getExpiredDailyPolicy();
    const keepDaily = policy !== 'delete';
    let deletedDailyStocks = 0;
    if (toArchive.length) {
      await putMany('expired_archive', toArchive);
    }
    if (expiredIds.length) {
      await deleteKeysMany('contracts', expiredIds);
      if (!keepDaily) {
        for (const oid of expiredIds) {
          if (!underlyingIds.has(oid)) {
            try {
              const ld = await getLastDailyDate(oid);
              if (ld) {
                await deleteDailyForStock(oid);
                deletedDailyStocks++;
              }
            } catch (e) {}
          }
        }
      }
    }

    if (!keepDaily) {
      for (const a of existingArchive) {
        const oid = String(a.option_id || '');
        if (!oid || underlyingIds.has(oid)) continue;
        try {
          const ld = await getLastDailyDate(oid);
          if (ld) {
            await deleteDailyForStock(oid);
            deletedDailyStocks++;
          }
        } catch (e) {}
      }
    }

    if (toArchive.length || deletedDailyStocks) {
      await setMeta('lastArchiveAt', Date.now());
    }
    return {
      archivedNow: toArchive.length,
      deletedDailyStocks,
      keptDailyHistory: keepDaily,
      expiredDailyPolicy: policy,
      archivedTotal: existingArchive.length + toArchive.filter((r) => !archMap.has(r.option_id)).length,
    };
  }

  async function getExpiredDailyPolicy() {
    const pol = await getMeta('expiredDailyPolicy');
    if (pol === 'after_push' || pol === 'keep' || pol === 'delete') return pol;
    const legacyKeep = await getMeta('keepExpiredHistory');
    if (legacyKeep === true) return 'keep';
    return 'after_push';
  }

  async function pruneExpiredDaily() {
    const [contracts, existingArchive] = await Promise.all([
      getAll('contracts'),
      getAll('expired_archive'),
    ]);
    const underlyingIds = new Set();
    for (const c of contracts) {
      if (c.underlying_id) underlyingIds.add(String(c.underlying_id));
    }
    for (const a of existingArchive) {
      if (a.underlying_id) underlyingIds.add(String(a.underlying_id));
    }
    let deletedDailyStocks = 0;
    for (const a of existingArchive) {
      const oid = String(a.option_id || '');
      if (!oid || underlyingIds.has(oid)) continue;
      try {
        const ld = await getLastDailyDate(oid);
        if (ld) {
          await deleteDailyForStock(oid);
          deletedDailyStocks++;
        }
      } catch (e) {}
    }
    if (deletedDailyStocks) {
      await setMeta('lastArchiveAt', Date.now());
    }
    return deletedDailyStocks;
  }

  async function getStats() {
    const [contracts, dailyCount, uScreens, cScreens, metricsCount, archivedCount, metaRows, handleRec] = await Promise.all([
      getAll('contracts'),
      countStore('daily_prices'),
      getAll('underlying_screen'),
      getAll('contract_screen'),
      countStore('contract_metrics'),
      countStore('expired_archive'),
      getAll('meta'),
      getOne('handles', 'optionyar_db'),
    ]);
    let calls = 0, puts = 0;
    const uSet = new Set();
    for (const c of contracts) {
      if (c.option_type === 'P') puts++;
      else calls++;
      if (c.underlying_id) uSet.add(c.underlying_id);
      else if (c.underlying) uSet.add(c.underlying);
    }
    let latestDate = '';
    for (const r of cScreens) {
      if (r.trade_date && r.trade_date > latestDate) latestDate = r.trade_date;
    }
    if (!latestDate) {
      for (const r of uScreens) {
        if (r.trade_date && r.trade_date > latestDate) latestDate = r.trade_date;
      }
    }
    let latestContracts = 0, latestPassed = 0, latestUnderlyings = 0, latestUPassed = 0;
    if (latestDate) {
      for (const r of cScreens) {
        if (r.trade_date === latestDate) {
          latestContracts++;
          if (Number(r.passed) === 1) latestPassed++;
        }
      }
      for (const r of uScreens) {
        if (r.trade_date === latestDate) {
          latestUnderlyings++;
          if (Number(r.passed) === 1) latestUPassed++;
        }
      }
    }
    const meta = {};
    for (const m of metaRows) meta[m.key] = m.value;
    return {
      contractsCount: contracts.length,
      callsCount: calls,
      putsCount: puts,
      underlyingsCount: uSet.size,
      dailyPricesCount: dailyCount,
      contractMetricsCount: metricsCount,
      archivedCount,
      latestScreenDate: latestDate,
      latestContracts,
      latestPassed,
      latestUnderlyings,
      latestUPassed,
      dbFileName: handleRec && handleRec.name ? handleRec.name : '',
      lastChainAt: meta.lastChainAt || 0,
      lastDailyAt: meta.lastDailyAt || 0,
      lastScreenAt: meta.lastScreenAt || 0,
      lastSyncAt: meta.lastSyncAt || 0,
      lastArchiveAt: meta.lastArchiveAt || 0,
    };
  }

  async function getLabStats() {
    const [opps, dailyCount, eventsCount, metaRows, handleRec] = await Promise.all([
      getAll('lab_opps'),
      countStore('lab_daily'),
      countStore('lab_events'),
      getAll('meta'),
      getOne('handles', 'optionyar_research_db'),
    ]);
    const meta = {};
    for (const m of metaRows) meta[m.key] = m.value;
    const uSet = new Set();
    let activeCount = 0;
    for (const o of opps) {
      if (o && o.underlying) uSet.add(o.underlying);
      if (o && o.status !== 'expired') activeCount++;
    }
    return {
      oppsCount: opps.length,
      activeCount,
      underlyingsCount: uSet.size,
      dailyCount,
      eventsCount,
      dbFileName: handleRec && handleRec.name ? handleRec.name : '',
      lastLabCaptureAt: meta.lastLabCaptureAt || 0,
      lastLabSyncAt: meta.lastLabSyncAt || 0,
    };
  }

  async function getAllLab() {
    const [opps, daily, events, stats] = await Promise.all([
      getAll('lab_opps'),
      getAll('lab_daily'),
      getAll('lab_events'),
      getLabStats(),
    ]);
    return { opps, daily, events, stats };
  }

  async function putLabBatch(p) {
    const rawOpps = Array.isArray(p && p.opps) ? p.opps : [];
    const rawDaily = Array.isArray(p && p.daily) ? p.daily : [];
    const rawEvents = Array.isArray(p && p.events) ? p.events : [];

    const opps = [];
    const daily = [];
    const events = [];
    let skippedInvalid = 0;

    for (const r of rawOpps) {
      if (r && typeof r === 'object' && r.opp_id != null && String(r.opp_id).trim() !== '') {
        opps.push(Object.assign({}, r, { opp_id: String(r.opp_id).trim() }));
      } else {
        skippedInvalid++;
      }
    }
    for (const r of rawDaily) {
      const td = r && typeof r === 'object' ? cleanDate(r.trade_date) : '';
      if (r && typeof r === 'object' && r.opp_id != null && String(r.opp_id).trim() !== '' && td) {
        daily.push(Object.assign({}, r, { opp_id: String(r.opp_id).trim(), trade_date: td }));
      } else {
        skippedInvalid++;
      }
    }
    for (const r of rawEvents) {
      if (r && typeof r === 'object' && r.event_id != null && String(r.event_id).trim() !== '') {
        events.push(Object.assign({}, r, {
          event_id: String(r.event_id).trim(),
          opp_id: r.opp_id != null ? String(r.opp_id).trim() : '',
        }));
      } else {
        skippedInvalid++;
      }
    }

    if (opps.length || daily.length || events.length) {
      const db = await openDb();
      const tx = db.transaction(['lab_opps', 'lab_daily', 'lab_events', 'meta'], 'readwrite');
      const sOpps = tx.objectStore('lab_opps');
      const sDaily = tx.objectStore('lab_daily');
      const sEvents = tx.objectStore('lab_events');
      const sMeta = tx.objectStore('meta');
      for (const r of opps) sOpps.put(r);
      for (const r of daily) sDaily.put(r);
      for (const r of events) sEvents.put(r);
      sMeta.put({ key: 'lastLabCaptureAt', value: Date.now() });
      await txDone(tx);
    }

    const stats = await getLabStats();
    return {
      oppsWritten: opps.length,
      dailyWritten: daily.length,
      eventsWritten: events.length,
      skippedInvalid,
      stats,
    };
  }

  async function clearLab() {
    const db = await openDb();
    const tx = db.transaction(['lab_opps', 'lab_daily', 'lab_events'], 'readwrite');
    tx.objectStore('lab_opps').clear();
    tx.objectStore('lab_daily').clear();
    tx.objectStore('lab_events').clear();
    await txDone(tx);
    await setMeta('lastLabCaptureAt', 0);
    return getLabStats();
  }

  async function deleteLabOpps(oppIds) {
    const ids = Array.from(new Set((Array.isArray(oppIds) ? oppIds : []).map((x) => String(x || '')).filter(Boolean)));
    if (!ids.length) return { deleted: 0, stats: await getLabStats() };
    const db = await openDb();
    const tx = db.transaction(['lab_opps', 'lab_daily', 'lab_events'], 'readwrite');
    const sOpps = tx.objectStore('lab_opps');
    const sDailyIdx = tx.objectStore('lab_daily').index('opp_id');
    const sEvIdx = tx.objectStore('lab_events').index('opp_id');
    const delByIdx = (idx, key) => {
      const req = idx.openCursor(IDBKeyRange.only(key));
      req.onsuccess = (ev) => {
        const cur = ev.target.result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
    };
    for (const id of ids) {
      sOpps.delete(id);
      delByIdx(sDailyIdx, id);
      delByIdx(sEvIdx, id);
    }
    await txDone(tx);
    const stats = await getLabStats();
    return { deleted: ids.length, stats };
  }

  root.OY_IDB = {
    DB_NAME,
    DB_VER,
    openDb,
    cleanDate,
    todayIso,
    putMany,
    putOne,
    getOne,
    deleteOne,
    deleteKeysMany,
    getAll,
    countStore,
    getByIndex,
    getDailyForStock,
    getLastDailyRow,
    getLastDailyDate,
    deleteDailyForStock,
    iterateDailyBatches,
    archiveExpired,
    getExpiredDailyPolicy,
    pruneExpiredDaily,
    getMeta,
    setMeta,
    getStats,
    getLabStats,
    getAllLab,
    putLabBatch,
    clearLab,
    deleteLabOpps,
  };
})(typeof self !== 'undefined' ? self : window);
