# -*- coding: utf-8 -*-
"""OptionYar Core Engine (v0.7.6) — Call + Put, Monthly Window (Traded vs Calendar Days),
Trade-Count Liquidity Score, New-Contract Support, Expired Archive & Black-Scholes IV/Greeks.
"""

import csv
import json
import math
import statistics
import time
import uuid
from datetime import datetime, timedelta

from .db import connect


# ============================================================
# توابع کمکی عمومی
# ============================================================

def _int_or_none(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _to_float(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _to_int(v, default=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def _clean_date(value):
    if value is None:
        return ""
    text = str(value).strip().replace("/", "-")
    if len(text) == 8 and text.isdigit():
        return f"{text[:4]}-{text[4:6]}-{text[6:8]}"
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    return text


def _key_norm(value):
    return "".join(ch.lower() for ch in str(value) if ch.isalnum())


def _deep_items(obj):
    if isinstance(obj, dict):
        for key, value in obj.items():
            yield key, value
            if isinstance(value, (dict, list)):
                yield from _deep_items(value)
    elif isinstance(obj, list):
        for value in obj:
            if isinstance(value, (dict, list)):
                yield from _deep_items(value)


def _pick(row, aliases):
    wanted = {_key_norm(x) for x in aliases}
    for key, value in _deep_items(row):
        if _key_norm(key) in wanted and value not in (None, ""):
            return value
    return None


def _daily_rows(con, instrument_id):
    return [
        dict(r)
        for r in con.execute(
            "SELECT * FROM daily_prices WHERE stock_id=? ORDER BY trade_date",
            (instrument_id,),
        ).fetchall()
    ]


def _latest_market_date(con):
    row = con.execute("SELECT MAX(trade_date) AS d FROM daily_prices").fetchone()
    if row and row["d"]:
        return str(row["d"])
    return datetime.now().strftime("%Y-%m-%d")


def compute_liquidity_score(mean_vol, mean_trades, mean_val_rials, stability, median_vol=None):
    """امتیاز ترکیبی نقدشوندگی (۰ تا ۱۰۰) جایگزین معیار سخت‌گیرانه CV حجم:
    - ۳۵٪ تعداد معاملات روزانه (لگاریتمی، اولویت بالا برای نمادهای پرتراکنش)
    - ۲۵٪ پایداری روزهای فعال در تقویم معاملاتی
    - ۲۰٪ پیوستگی میانه به میانگین حجم (بدون جریمه رشد ناگهانی حجم)
    - ۱۰٪ ارزش معاملات روزانه با مقیاس لگاریتمی (برحسب میلیون تومان)
    - ۱۰٪ میانگین حجم معاملات (لگاریتمی)
    """
    trade_part = min(1.0, math.log10(1.0 + max(0.0, mean_trades)) / math.log10(1.0 + 50.0)) * 35.0
    stab_part = min(1.0, max(0.0, stability)) * 25.0
    if mean_vol > 0 and median_vol is not None:
        cont_ratio = min(1.0, max(0.0, median_vol / mean_vol))
    else:
        cont_ratio = 0.0
    cont_part = cont_ratio * 20.0
    val_m_toman = max(0.0, mean_val_rials / 1e7)
    val_part = min(1.0, math.log10(1.0 + val_m_toman) / math.log10(1.0 + 200.0)) * 10.0
    vol_part = min(1.0, math.log10(1.0 + max(0.0, mean_vol)) / math.log10(1.0 + 2000.0)) * 10.0
    return round(trade_part + stab_part + cont_part + val_part + vol_part, 1)


_CS_COLS = [
    "option_id", "symbol", "underlying", "underlying_id", "option_type", "expiry", "strike", "trade_date",
    "mean_volume", "median_volume", "mean_trade_count", "mean_trade_value", "liquidity_stability",
    "liquidity_score", "volume_cv", "mean_spread_rel", "p95_spread_rel", "mean_bid_vol", "mean_ask_vol",
    "sigma_price", "open_interest", "days_to_maturity", "is_new", "passed", "reason", "stage",
    "active_days", "total_days", "cal_days", "lookback_days", "avg_mode", "last_price", "fetched_at",
]

_CS_UPSERT_SQL = (
    "INSERT INTO contract_screen (" + ",".join(_CS_COLS) + ") VALUES (" + ",".join("?" * len(_CS_COLS)) + ") "
    """ON CONFLICT(option_id, trade_date) DO UPDATE SET
         symbol=excluded.symbol,
         underlying=excluded.underlying,
         underlying_id=excluded.underlying_id,
         option_type=COALESCE(excluded.option_type, contract_screen.option_type),
         expiry=excluded.expiry,
         strike=excluded.strike,
         mean_volume=excluded.mean_volume,
         median_volume=COALESCE(excluded.median_volume, contract_screen.median_volume),
         mean_trade_count=excluded.mean_trade_count,
         mean_trade_value=COALESCE(excluded.mean_trade_value, contract_screen.mean_trade_value),
         liquidity_stability=excluded.liquidity_stability,
         liquidity_score=COALESCE(excluded.liquidity_score, contract_screen.liquidity_score),
         volume_cv=excluded.volume_cv,
         mean_spread_rel=COALESCE(excluded.mean_spread_rel, contract_screen.mean_spread_rel),
         p95_spread_rel=COALESCE(excluded.p95_spread_rel, contract_screen.p95_spread_rel),
         mean_bid_vol=COALESCE(excluded.mean_bid_vol, contract_screen.mean_bid_vol),
         mean_ask_vol=COALESCE(excluded.mean_ask_vol, contract_screen.mean_ask_vol),
         sigma_price=excluded.sigma_price,
         open_interest=COALESCE(excluded.open_interest, contract_screen.open_interest),
         days_to_maturity=excluded.days_to_maturity,
         is_new=COALESCE(excluded.is_new, contract_screen.is_new),
         passed=excluded.passed,
         reason=excluded.reason,
         stage=CASE WHEN contract_screen.stage='secondary' AND excluded.stage='initial'
                    THEN contract_screen.stage ELSE excluded.stage END,
         active_days=excluded.active_days,
         total_days=excluded.total_days,
         cal_days=excluded.cal_days,
         lookback_days=excluded.lookback_days,
         avg_mode=excluded.avg_mode,
         last_price=excluded.last_price,
         fetched_at=excluded.fetched_at"""
)


def _upsert_contract_screen(con, **row):
    """همان منطق Push افزونه: نتایج غربال ثانویه (اسپرد/عمق) با اجرای دوبارهٔ غربال اولیه پاک نمی‌شود."""
    con.execute(_CS_UPSERT_SQL, tuple(row.get(k) for k in _CS_COLS))


def _prune_api_raw(con, keep=3):
    """جدول api_raw فقط چند ردیف آخر را نگه می‌دارد تا فایل مشترک (که مرورگر کامل در حافظه می‌خواند) حجیم نشود."""
    con.execute(
        "DELETE FROM api_raw WHERE id NOT IN (SELECT id FROM api_raw ORDER BY id DESC LIMIT ?)",
        (int(keep),),
    )


# ============================================================
# وارد کردن قراردادها از CSV
# ============================================================

def import_contracts(csv_path, db_path="optionyar.db"):
    con = connect(db_path)
    count = 0
    with open(csv_path, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            raw_typ = r.get("option_type", "C").strip().upper()
            typ = "P" if raw_typ in ("P", "PUT") else "C"
            con.execute(
                """INSERT OR REPLACE INTO contracts
                (option_id,symbol,underlying,option_type,strike,expiry,multiplier,underlying_id)
                VALUES(?,?,?,?,?,?,?,?)""",
                (
                    r["option_id"].strip(),
                    r["symbol"].strip(),
                    r["underlying"].strip(),
                    typ,
                    float(r["strike"]),
                    _clean_date(r["expiry"]),
                    float(r["multiplier"]),
                    (r.get("underlying_id") or "").strip() or None,
                ),
            )
            count += 1
    con.commit()
    con.close()
    return count


# ============================================================
# همگام‌سازی قراردادها از MarketWatch (کال + پوت)
# ============================================================

def _insert_contract_side(con, r, side, today_str):
    if side == "C":
        oid = r.get("insCode_C") or _pick(r, ["CallInstrumentCode", "CallInstrumentId", "CallInsCode"])
        sym = r.get("lVal18AFC_C") or _pick(r, ["CallTicker", "CallSymbol", "CallInstrumentName"])
        last_px = _to_float(r.get("pDrCotVal_C") or r.get("last_C"))
        close_px = _to_float(r.get("pClosing_C") or r.get("close_C"))
    else:
        oid = r.get("insCode_P") or _pick(r, ["PutInstrumentCode", "PutInstrumentId", "PutInsCode"])
        sym = r.get("lVal18AFC_P") or _pick(r, ["PutTicker", "PutSymbol", "PutInstrumentName"])
        last_px = _to_float(r.get("pDrCotVal_P") or r.get("last_P"))
        close_px = _to_float(r.get("pClosing_P") or r.get("close_P"))

    strike = r.get("strikePrice") or _pick(r, ["StrikePrice", "Strike"])
    expiry = r.get("endDate") or _pick(r, ["EndJalaliDate", "MaturityJalaliDate", "ExpiryDate", "EndDate"])
    multiplier = r.get("contractSize") or _pick(r, ["ContractSize", "ContractMultiplier", "Multiplier"])
    underlying_id = r.get("uaInsCode") or _pick(r, ["UnderlyingInstrumentCode", "UnderlyingInsCode"])
    underlying_ticker = r.get("lval30_UA") or _pick(r, ["UnderlyingTicker", "UnderlyingSymbol", "BaseTicker"])

    if not all([oid, sym, strike, expiry, multiplier, underlying_id, underlying_ticker]):
        return None

    clean_exp = _clean_date(expiry)
    oid_s = str(oid)
    prev = con.execute(
        "SELECT last_price, close_price, last_date FROM contracts WHERE option_id=?",
        (oid_s,),
    ).fetchone()
    fresh_today = (last_px > 0 or close_px > 0)  # قیمت همین دریافت (نه مقدار منتقل‌شده از دیروز)
    if last_px <= 0 and prev and _to_float(prev["last_price"]) > 0:
        last_px = _to_float(prev["last_price"])
    if close_px <= 0 and prev and _to_float(prev["close_price"]) > 0:
        close_px = _to_float(prev["close_price"])
    last_date = today_str if fresh_today else ((prev["last_date"] or "") if prev else "")

    con.execute(
        """INSERT OR REPLACE INTO contracts
        (option_id,symbol,underlying,option_type,strike,expiry,multiplier,underlying_id,
         last_price,close_price,last_date,fetched_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            oid_s,
            str(sym).strip(),
            str(underlying_ticker).strip(),
            side,
            float(strike),
            clean_exp,
            float(multiplier),
            str(underlying_id),
            last_px,
            close_px,
            last_date,
            int(time.time() * 1000),
        ),
    )
    return str(underlying_ticker).strip(), clean_exp


def build_chain_from_market_watch(client, db_path="optionyar.db", auto_archive=True, save_raw=False):
    """دریافت زنجیرهٔ کامل اختیار معامله (کال + پوت) از MarketWatch و ذخیره در contracts."""
    url, payload, rows = client.option_market()
    con = connect(db_path)
    if save_raw:
        con.execute(
            "INSERT INTO api_raw(endpoint,payload) VALUES(?,?)",
            (url, json.dumps(payload, ensure_ascii=False)),
        )
    _prune_api_raw(con)

    today_str = datetime.now().strftime("%Y-%m-%d")
    stats = {
        "rows": len(rows),
        "calls_inserted": 0,
        "puts_inserted": 0,
        "skipped": 0,
        "underlyings": set(),
    }

    print(f"Building option chain (Calls + Puts) from MarketWatch: {len(rows)} raw rows", flush=True)

    for r in rows:
        any_ok = False
        try:
            res_c = _insert_contract_side(con, r, "C", today_str)
            if res_c:
                stats["calls_inserted"] += 1
                stats["underlyings"].add(res_c[0])
                any_ok = True
        except (TypeError, ValueError):
            pass

        try:
            res_p = _insert_contract_side(con, r, "P", today_str)
            if res_p:
                stats["puts_inserted"] += 1
                stats["underlyings"].add(res_p[0])
                any_ok = True
        except (TypeError, ValueError):
            pass

        if not any_ok:
            stats["skipped"] += 1

    con.commit()
    con.close()

    if auto_archive:
        stats["archive"] = archive_expired(db_path)

    stats["underlyings"] = sorted(stats["underlyings"])
    print(
        f"Chain built: calls={stats['calls_inserted']}, puts={stats['puts_inserted']}, "
        f"skipped={stats['skipped']}, underlyings={len(stats['underlyings'])}"
    )
    return stats


def sync_option_contracts(client, underlying_ticker="فزر", db_path="optionyar.db"):
    """سازگاری با کدهای قدیمی‌تر برای دریافت یک نماد پایه خاص (کال + پوت)."""
    res = build_chain_from_market_watch(client, db_path)
    con = connect(db_path)
    exps = [
        r["expiry"]
        for r in con.execute(
            "SELECT DISTINCT expiry FROM contracts WHERE underlying=? ORDER BY expiry",
            (underlying_ticker,),
        ).fetchall()
        if r["expiry"]
    ]
    uid_row = con.execute(
        "SELECT underlying_id FROM contracts WHERE underlying=? LIMIT 1",
        (underlying_ticker,),
    ).fetchone()
    cnt = con.execute(
        "SELECT COUNT(*) AS n FROM contracts WHERE underlying=?",
        (underlying_ticker,),
    ).fetchone()["n"]
    con.close()
    return {
        "market_rows": res["rows"],
        "contracts_for_underlying": cnt,
        "expiries": exps,
        "underlying_id": uid_row["underlying_id"] if uid_row else None,
    }


def archive_expired(db_path="optionyar.db", prune_daily=True):
    """بایگانی سبک قراردادهای سررسیدشده: مشخصات قرارداد (نماد، قیمت اعمال، سررسید، آخرین قیمت‌ها) در expired_archive
    می‌ماند تا برای تب نمودار سود/زیان قابل استفاده باشد و سابقهٔ روزانهٔ آن‌ها (برای کم‌حجم ماندن دیتابیس) حذف
    می‌شود. با prune_daily=False سابقهٔ روزانه نگه داشته می‌شود."""
    today = datetime.now().strftime("%Y-%m-%d")
    con = connect(db_path)
    u_ids = {
        str(r["underlying_id"])
        for r in con.execute("SELECT DISTINCT underlying_id FROM contracts WHERE underlying_id IS NOT NULL").fetchall()
        if r["underlying_id"]
    }
    for r in con.execute("SELECT DISTINCT underlying_id FROM expired_archive WHERE underlying_id IS NOT NULL").fetchall():
        if r["underlying_id"]:
            u_ids.add(str(r["underlying_id"]))

    expired_rows = [
        dict(r)
        for r in con.execute(
            "SELECT * FROM contracts WHERE expiry IS NOT NULL AND expiry<>'' AND expiry < ?",
            (today,),
        ).fetchall()
    ]

    archived_now = 0
    deleted_daily_stocks = 0
    now_ms = int(time.time() * 1000)

    for c in expired_rows:
        oid = str(c["option_id"])
        last_px = _to_float(c.get("last_price"))
        close_px = _to_float(c.get("close_price"))
        last_dt = str(c.get("last_date") or "")

        if last_px <= 0 or close_px <= 0:
            last_row = con.execute(
                """SELECT trade_date, last_price, close_price
                FROM daily_prices WHERE stock_id=?
                ORDER BY trade_date DESC LIMIT 1""",
                (oid,),
            ).fetchone()
            if last_row:
                if last_px <= 0:
                    last_px = _to_float(last_row["last_price"]) or _to_float(last_row["close_price"])
                if close_px <= 0:
                    close_px = _to_float(last_row["close_price"]) or last_px
                if not last_dt:
                    last_dt = str(last_row["trade_date"] or "")

        con.execute(
            """INSERT OR REPLACE INTO expired_archive
            (option_id,symbol,underlying,underlying_id,option_type,strike,expiry,
             multiplier,last_price,close_price,last_date,archived_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                oid,
                c["symbol"],
                c.get("underlying") or "",
                c.get("underlying_id") or "",
                c.get("option_type") or "C",
                _to_float(c.get("strike")),
                c["expiry"],
                _to_float(c.get("multiplier"), 1000.0),
                last_px,
                close_px,
                last_dt or c["expiry"],
                now_ms,
            ),
        )
        con.execute("DELETE FROM contracts WHERE option_id=?", (oid,))
        archived_now += 1
        if prune_daily and oid not in u_ids:
            cur = con.execute("DELETE FROM daily_prices WHERE stock_id=?", (oid,))
            if cur.rowcount > 0:
                deleted_daily_stocks += 1

    # پاکسازی سابقه روزانه باقیمانده برای بایگانی‌های قبلی (فقط در حالت prune_daily)
    if prune_daily:
        for r in con.execute("SELECT option_id FROM expired_archive").fetchall():
            oid = str(r["option_id"])
            if oid not in u_ids:
                cur = con.execute("DELETE FROM daily_prices WHERE stock_id=?", (oid,))
                if cur.rowcount > 0:
                    deleted_daily_stocks += 1

    con.commit()
    total_arch = con.execute("SELECT COUNT(*) AS n FROM expired_archive").fetchone()["n"]
    con.close()
    if archived_now or deleted_daily_stocks:
        print(
            f"Archive completed: archived_now={archived_now}, "
            f"deleted_daily_stocks={deleted_daily_stocks}, total_archived={total_arch}"
        )
    return {
        "archived_now": archived_now,
        "deleted_daily_stocks": deleted_daily_stocks,
        "total_archived": total_arch,
    }


def get_underlying_id(underlying, db_path="optionyar.db"):
    con = connect(db_path)
    row = con.execute(
        """SELECT underlying_id FROM contracts
        WHERE underlying=? AND underlying_id IS NOT NULL AND underlying_id<>''
        LIMIT 1""",
        (underlying,),
    ).fetchone()
    con.close()
    return row["underlying_id"] if row else None


def get_expiries(underlying, db_path="optionyar.db"):
    con = connect(db_path)
    rows = con.execute(
        "SELECT DISTINCT expiry FROM contracts WHERE underlying=? ORDER BY expiry",
        (underlying,),
    ).fetchall()
    con.close()
    return [r["expiry"] for r in rows if r["expiry"]]


# ============================================================
# دریافت OHLCV روزانه (کامل و افزایشی)
# ============================================================

def ingest_daily(client, stock_id, db_path="optionyar.db", save_raw=False):
    con = connect(db_path)
    url, payload, rows = client.daily_stock(stock_id)
    if save_raw:
        con.execute(
            "INSERT INTO api_raw(endpoint,payload) VALUES(?,?)",
            (url, json.dumps(payload, ensure_ascii=False)),
        )
    count = 0
    latest_dt = ""
    latest_last = 0.0
    latest_close = 0.0
    batch = []
    fetched_at = int(time.time() * 1000)

    for x in rows:
        d = str(x.get("dEven", ""))
        try:
            date = datetime.strptime(d, "%Y%m%d").strftime("%Y-%m-%d")
        except ValueError:
            continue
        open_px = _to_float(x.get("priceFirst") or x.get("pOpen") or x.get("pDrCotVal"))
        last_px = _to_float(x.get("pDrCotVal") or x.get("pClosing") or open_px)
        high_px = _to_float(x.get("priceMax") or x.get("pMax"))
        low_px = _to_float(x.get("priceMin") or x.get("pMin"))
        close_px = _to_float(x.get("pClosing") or last_px)
        vol = _to_float(x.get("qTotTran5J") or x.get("pMeOfShares"))
        trd = _to_int(x.get("zTotTran"))
        val = _to_float(x.get("qTotCap") or x.get("qTotCap5J") or x.get("pMeOfValue"))
        if not (close_px > 0 or last_px > 0 or vol > 0):
            continue

        if date >= latest_dt:
            latest_dt = date
            latest_last = last_px
            latest_close = close_px

        batch.append(
            (
                str(stock_id),
                date,
                open_px or last_px,
                high_px,
                low_px,
                close_px or last_px,
                vol,
                trd,
                val,
                None if not save_raw else json.dumps(x, ensure_ascii=False),
                last_px or close_px,
                fetched_at,
            )
        )
        count += 1

    if batch:
        con.executemany(
            """INSERT INTO daily_prices
            (stock_id,trade_date,open_price,high_price,low_price,close_price,
             volume,trade_count,trade_value,raw_json,last_price,fetched_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(stock_id,trade_date) DO UPDATE SET
              open_price=excluded.open_price,
              high_price=excluded.high_price,
              low_price=excluded.low_price,
              close_price=excluded.close_price,
              volume=excluded.volume,
              trade_count=excluded.trade_count,
              trade_value=excluded.trade_value,
              raw_json=COALESCE(excluded.raw_json, daily_prices.raw_json),
              last_price=excluded.last_price,
              fetched_at=excluded.fetched_at""",
            batch,
        )

    if latest_dt and (latest_last > 0 or latest_close > 0):
        con.execute(
            """UPDATE contracts
            SET last_price = CASE WHEN ? > 0 THEN ? ELSE last_price END,
                close_price = CASE WHEN ? > 0 THEN ? ELSE close_price END,
                last_date = ?,
                fetched_at = ?
            WHERE option_id = ?""",
            (latest_last, latest_last, latest_close, latest_close, latest_dt, fetched_at, str(stock_id)),
        )

    con.commit()
    con.close()
    return count


def fetch_ohlcv_for_all(client, db_path="optionyar.db", incremental=False, save_raw=False):
    """دریافت OHLCV روزانه برای همهٔ سهم‌های پایه و قراردادهای آپشن.

    حالت incremental: ابتدا یک سهم پایه (probe) دریافت می‌شود تا آخرین روز بازار مشخص شود؛ سپس فقط نمادهایی که
    آخرین روزشان از آن عقب‌تر است (و قبلاً برای همان روز بررسی نشده‌اند) دوباره دریافت می‌شوند.
    """
    con = connect(db_path)

    id_to_symbol = {}
    underlying_ids = []
    for r in con.execute(
        """SELECT DISTINCT underlying_id AS id, underlying AS symbol
        FROM contracts WHERE underlying_id IS NOT NULL AND underlying_id<>''"""
    ):
        id_to_symbol[str(r["id"])] = r["symbol"]
        underlying_ids.append(str(r["id"]))
    for r in con.execute("SELECT option_id AS id, symbol FROM contracts"):
        id_to_symbol.setdefault(str(r["id"]), r["symbol"])

    instrument_ids = list(id_to_symbol.keys())
    con.close()

    total = len(instrument_ids)
    stats = {"instruments": total, "rows": 0, "skipped_fresh": 0, "errors": [], "latest_market_date": ""}

    latest_market_date = ""
    last_date_map = {}
    checked = {}
    probed = set()

    if incremental and underlying_ids:
        # probe: دریافت اولین سهم پایهٔ دارای داده برای فهمیدن آخرین روز بازار
        for uid in underlying_ids:
            try:
                print(f"Probing latest market date via {id_to_symbol.get(uid, uid)} ({uid})", flush=True)
                stats["rows"] += ingest_daily(client, uid, db_path, save_raw=save_raw)
                probed.add(uid)
            except Exception as exc:
                stats["errors"].append(f"probe {uid}: {exc}")
                continue
            con = connect(db_path)
            row = con.execute("SELECT MAX(trade_date) AS d FROM daily_prices WHERE stock_id=?", (uid,)).fetchone()
            con.close()
            if row and row["d"]:
                latest_market_date = str(row["d"])
                break

        con = connect(db_path)
        for r in con.execute("SELECT stock_id, MAX(trade_date) AS md FROM daily_prices GROUP BY stock_id").fetchall():
            last_date_map[str(r["stock_id"])] = str(r["md"] or "")
        for r in con.execute("SELECT stock_id, checked_date FROM daily_checked").fetchall():
            checked[str(r["stock_id"])] = str(r["checked_date"] or "")
        con.close()
    stats["latest_market_date"] = latest_market_date

    newly_checked = []
    for idx, iid in enumerate(instrument_ids, start=1):
        symbol = id_to_symbol.get(iid, iid)
        if iid in probed:
            newly_checked.append((iid, latest_market_date))
            continue
        if incremental and latest_market_date and (
            last_date_map.get(iid, "") >= latest_market_date or checked.get(iid, "") >= latest_market_date
        ):
            stats["skipped_fresh"] += 1
            continue
        print(f"[{idx}/{total}] Fetching OHLCV: {symbol} ({iid})", flush=True)
        try:
            n = ingest_daily(client, iid, db_path, save_raw=save_raw)
            stats["rows"] += n
            if incremental and latest_market_date:
                newly_checked.append((iid, latest_market_date))
            print(f"[{idx}/{total}] {symbol}: {n} rows", flush=True)
        except Exception as e:
            stats["errors"].append(f"{symbol} ({iid}): {e}")
            print(f"[{idx}/{total}] {symbol}: ERROR {e}", flush=True)

    if newly_checked:
        con = connect(db_path)
        con.executemany("INSERT OR REPLACE INTO daily_checked(stock_id, checked_date) VALUES(?,?)", newly_checked)
        con.commit()
        con.close()

    print(
        f"OHLCV download finished. Instruments={total}, rows={stats['rows']}, "
        f"skipped_fresh={stats['skipped_fresh']}, errors={len(stats['errors'])}"
    )
    return stats


# ============================================================
# دریافت ریزمعاملات و دفتر سفارش — فقط برای قراردادهای passed=1
# ============================================================

def _ingest_contract_intraday(client, con, oid, symbol, date_str, stats):
    try:
        url, payload, rows = client.trade_history(oid, date_str)
        n_tr = 0
        for x in rows:
            if _int_or_none(x.get("nTran")) is None:
                continue  # بدون شمارهٔ معامله، UNIQUE جلوی تکرار را نمی‌گیرد
            con.execute(
                """INSERT OR IGNORE INTO trades
                (option_id,trade_date,trade_no,time_int,volume,price,raw_json)
                VALUES(?,?,?,?,?,?,?)""",
                (
                    oid,
                    date_str,
                    _int_or_none(x.get("nTran")),
                    _int_or_none(x.get("hEven")),
                    _int_or_none(x.get("qTitTran")),
                    float(x.get("pTran") or 0),
                    json.dumps(x, ensure_ascii=False),
                ),
            )
            stats["trades"] += 1
            n_tr += 1
    except Exception as e:
        n_tr = 0
        stats["errors"].append(f"{symbol} trades: {e}")

    try:
        url, payload, rows = client.best_limits(oid, date_str)
        n_book = 0
        for x in rows:
            try:
                level = int(x.get("number"))
                time_int = int(x.get("hEven"))
            except (TypeError, ValueError):
                continue
            ref_id = x.get("refID")
            con.execute(
                """INSERT OR IGNORE INTO order_books
                (option_id,trade_date,idn,d_even,time_int,ref_id,level,
                 bid_price,bid_volume,bid_count,ask_price,ask_volume,ask_count,raw_json)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    oid,
                    date_str,
                    _int_or_none(x.get("idn")),
                    _int_or_none(x.get("dEven")),
                    time_int,
                    str(ref_id) if ref_id is not None else None,
                    level,
                    float(x.get("pMeDem") or 0),
                    int(x.get("qTitMeDem") or 0),
                    int(x.get("zOrdMeDem") or 0),
                    float(x.get("pMeOf") or 0),
                    int(x.get("qTitMeOf") or 0),
                    int(x.get("zOrdMeOf") or 0),
                    json.dumps(x, ensure_ascii=False),
                ),
            )
            stats["book_rows"] += 1
            n_book += 1
    except Exception as e:
        n_book = 0
        stats["errors"].append(f"{symbol} book: {e}")

    return n_tr, n_book


def ingest_day_for_passed(client, date_str, db_path="optionyar.db", screen_date=None):
    """دریافت ریزمعاملات و دفتر سفارش فقط برای قراردادهایی که در آخرین غربالگری passed=1 هستند."""
    con = connect(db_path)
    if screen_date is None:
        row = con.execute("SELECT MAX(trade_date) AS d FROM contract_screen").fetchone()
        screen_date = row["d"] if row and row["d"] else date_str

    passed = [
        dict(r)
        for r in con.execute(
            """SELECT cs.option_id, cs.symbol
            FROM contract_screen cs
            WHERE cs.trade_date = ? AND cs.passed = 1""",
            (screen_date,),
        ).fetchall()
    ]
    total = len(passed)
    stats = {"contracts": total, "screen_date": screen_date, "trades": 0, "book_rows": 0, "errors": []}

    for idx, c in enumerate(passed, start=1):
        oid = c["option_id"]
        symbol = c["symbol"]
        print(f"[{idx}/{total}] Ingesting intraday: {symbol} ({oid})", flush=True)
        n_tr, n_book = _ingest_contract_intraday(client, con, oid, symbol, date_str, stats)
        print(f"[{idx}/{total}] {symbol}: trades={n_tr}, book_rows={n_book}", flush=True)

    con.commit()
    con.close()
    print(
        f"Intraday ingest finished for {date_str}. "
        f"contracts={total}, trades={stats['trades']}, book_rows={stats['book_rows']}, "
        f"errors={len(stats['errors'])}"
    )
    return stats


def ingest_history_range_for_passed(client, start_date, end_date, db_path="optionyar.db", screen_date=None):
    start = datetime.strptime(start_date, "%Y-%m-%d")
    end = datetime.strptime(end_date, "%Y-%m-%d")
    days = []
    cur = start
    while cur <= end:
        days.append(cur.strftime("%Y-%m-%d"))
        cur += timedelta(days=1)

    total = len(days)
    stats = {"days": total, "results": {}, "errors": []}
    for idx, d in enumerate(days, start=1):
        print(f"[{idx}/{total}] Ingesting history for {d}", flush=True)
        try:
            stats["results"][d] = ingest_day_for_passed(client, d, db_path, screen_date=screen_date)
        except Exception as e:
            stats["errors"].append(f"{d}: {e}")
            print(f"[{idx}/{total}] {d}: ERROR {e}", flush=True)

    print(f"History ingest finished. days={total}, errors={len(stats['errors'])}")
    return stats


# ============================================================
# غربال سهم پایه (بر اساس OHLCV و پنجره زمانی اخیر)
# ============================================================

def _cutoff_iso(trade_date_iso, lookback_days):
    if not lookback_days or lookback_days <= 0 or not trade_date_iso:
        return ""
    ref = datetime.strptime(trade_date_iso[:10], "%Y-%m-%d")
    return (ref - timedelta(days=max(1, int(lookback_days)) - 1)).strftime("%Y-%m-%d")


def _diff_cal_days(start_iso, end_iso):
    if not start_iso or not end_iso:
        return 1
    s = datetime.strptime(start_iso[:10], "%Y-%m-%d")
    e = datetime.strptime(end_iso[:10], "%Y-%m-%d")
    if e < s:
        return 1
    return max(1, (e - s).days + 1)


def screen_underlyings(
    db_path="optionyar.db",
    trade_date=None,
    lookback_days=30,
    avg_by_traded_days=True,
    min_stability=0.3,
    min_sigma=0.005,
    max_sigma=0.06,
    min_volume=50000.0,
    min_trades=20.0,
    low_percentile=0.0,
):
    """غربال سطح سهم پایه با حداقل حجم مطلق (پیش‌فرض ۵۰٬۰۰۰)، حداقل تعداد معامله (پیش‌فرض ۲۰)، بازهٔ ماهانه و انتخاب مبنای روز معاملاتی/تقویمی."""
    con = connect(db_path)
    if trade_date is None:
        trade_date = _latest_market_date(con)

    underlyings = {}
    for r in con.execute(
        """SELECT DISTINCT underlying, underlying_id FROM contracts
        WHERE underlying_id IS NOT NULL AND underlying_id<>''"""
    ):
        underlyings[r["underlying"]] = r["underlying_id"]

    lookback = max(0, int(lookback_days or 0))
    cutoff = _cutoff_iso(trade_date, lookback)
    min_hist = 2 if (0 < lookback < 10) else 5

    stats_all = {}
    for name, sid in underlyings.items():
        all_rows = _daily_rows(con, sid)
        if not all_rows:
            continue
        sub = [
            r for r in all_rows
            if r["trade_date"] and r["trade_date"] <= trade_date and (not cutoff or r["trade_date"] >= cutoff)
        ]
        if len(sub) < min_hist:
            continue

        first_ud = sub[0]["trade_date"]
        start_iso = cutoff if (cutoff and first_ud < cutoff) else first_ud
        cal_days = _diff_cal_days(start_iso, trade_date)

        active_rows = [r for r in sub if _to_float(r["volume"]) > 0]
        active_cnt = len(active_rows)
        denom = max(1, active_cnt) if avg_by_traded_days else cal_days

        sum_vol = sum(_to_float(r["volume"]) for r in active_rows)
        sum_trd = sum(_to_int(r["trade_count"]) for r in active_rows)
        sum_val = sum(_to_float(r["trade_value"]) for r in active_rows)

        mean_vol = (sum_vol / denom) if active_cnt else 0.0
        mean_trades = (sum_trd / denom) if active_cnt else 0.0
        mean_value = (sum_val / denom) if active_cnt else 0.0
        stability = active_cnt / len(sub) if sub else 0.0

        vol_series = (
            [_to_float(r["volume"]) for r in active_rows]
            if avg_by_traded_days
            else [_to_float(r["volume"]) for r in active_rows] + [0.0] * max(0, cal_days - active_cnt)
        )
        cv = (statistics.pstdev(vol_series) / mean_vol) if (mean_vol > 0 and vol_series) else 999.0

        closes = [_to_float(r["close_price"]) for r in sub if _to_float(r["close_price"]) > 0]
        if len(closes) >= 2:
            rets = [
                (closes[i] - closes[i - 1]) / closes[i - 1]
                for i in range(1, len(closes))
                if closes[i - 1] > 0
            ]
            sigma = statistics.pstdev(rets) if len(rets) > 1 else 0.0
        else:
            sigma = 0.0

        stats_all[name] = {
            "underlying_id": sid,
            "mean_volume": mean_vol,
            "mean_trade_count": mean_trades,
            "mean_trade_value": mean_value,
            "sigma_daily": sigma,
            "liquidity_stability": stability,
            "volume_cv": cv,
            "active_days": active_cnt,
            "total_days": len(sub),
            "cal_days": cal_days,
        }

    if not stats_all:
        con.close()
        print("No underlying data available for screening.")
        return {"underlyings": 0, "passed": 0, "trade_date": trade_date}

    vols = sorted(v["mean_volume"] for v in stats_all.values())
    pct_val = max(0.0, min(0.9, float(low_percentile or 0.0)))
    pct_threshold = vols[min(len(vols) - 1, int(len(vols) * pct_val))] if (vols and pct_val > 0) else 0.0
    vol_threshold = max(max(0.0, float(min_volume or 0.0)), pct_threshold)

    passed = 0
    screen_ts = int(time.time() * 1000)
    for name, s in stats_all.items():
        reasons = []
        if s["mean_volume"] < vol_threshold:
            reasons.append("low_volume")
        if float(min_trades or 0.0) > 0 and s["mean_trade_count"] < float(min_trades):
            reasons.append("low_trades")
        if s["liquidity_stability"] < min_stability:
            reasons.append("unstable")
        if s["sigma_daily"] < min_sigma:
            reasons.append("low_sigma")
        if s["sigma_daily"] > max_sigma:
            reasons.append("high_sigma")
        ok = len(reasons) == 0
        passed += 1 if ok else 0
        con.execute(
            """INSERT OR REPLACE INTO underlying_screen
            (underlying,underlying_id,trade_date,mean_volume,mean_trade_count,
             mean_trade_value,sigma_daily,liquidity_stability,volume_cv,
             active_days,total_days,cal_days,lookback_days,avg_mode,passed,reason,fetched_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                name,
                s["underlying_id"],
                trade_date,
                s["mean_volume"],
                s["mean_trade_count"],
                s["mean_trade_value"],
                s["sigma_daily"],
                s["liquidity_stability"],
                s["volume_cv"],
                s["active_days"],
                s["total_days"],
                s["cal_days"],
                lookback,
                "traded" if avg_by_traded_days else "calendar",
                1 if ok else 0,
                ",".join(reasons),
                screen_ts,
            ),
        )
    con.commit()
    con.close()
    print(f"Underlying screening done. total={len(stats_all)}, passed={passed}, date={trade_date}")
    return {"underlyings": len(stats_all), "passed": passed, "trade_date": trade_date}


# ============================================================
# غربال اولیه قراردادها (کال + پوت، تراز تقویم پایه و امتیاز نقدشوندگی)
# ============================================================

def screen_contracts_initial(
    db_path="optionyar.db",
    trade_date=None,
    lookback_days=30,
    avg_by_traded_days=True,
    min_volume=100,
    min_trades=5,
    min_value=0.0,
    min_stability=0.5,
    min_score=40.0,
    min_sigma=0.005,
    min_days=0,
    option_types="ALL",
    respect_underlying_screen=True,
):
    """غربال اولیه قراردادها (کال و پوت) با بازهٔ ماهانه (پیش‌فرض ۳۰ روز تقویمی):
    - avg_by_traded_days=True: میانگین فقط روی روزهای معامله‌شده (بدون روزهای بازِ بدون معامله)
    - avg_by_traded_days=False: میانگین تقسیم بر کل روزهای تقویمی بازه (مثلاً ۳۰ روز)
    - پایداری همواره نسبت روزهای معامله‌شده به کل روزهای باز بودن بازار در بازه محاسبه می‌شود.
    """
    con = connect(db_path)
    if trade_date is None:
        trade_date = _latest_market_date(con)

    passed_underlyings = {
        r["underlying"]
        for r in con.execute(
            "SELECT underlying FROM underlying_screen WHERE trade_date=? AND passed=1",
            (trade_date,),
        ).fetchall()
    }

    opt_filter = str(option_types or "ALL").strip().upper()
    if opt_filter in ("C", "CALL"):
        all_contracts = con.execute("SELECT * FROM contracts WHERE option_type='C'").fetchall()
    elif opt_filter in ("P", "PUT"):
        all_contracts = con.execute("SELECT * FROM contracts WHERE option_type='P'").fetchall()
    else:
        all_contracts = con.execute("SELECT * FROM contracts").fetchall()

    # کش تقویم معاملاتی سهم‌های پایه
    u_dates_cache = {}
    for c in all_contracts:
        uid = c["underlying_id"]
        if uid and uid not in u_dates_cache:
            u_dates_cache[uid] = [
                r["trade_date"]
                for r in con.execute(
                    "SELECT trade_date FROM daily_prices WHERE stock_id=? AND trade_date<=? ORDER BY trade_date",
                    (uid, trade_date),
                ).fetchall()
                if r["trade_date"]
            ]

    lookback = max(0, int(lookback_days or 0))
    cutoff = _cutoff_iso(trade_date, lookback)
    min_hist = 2 if (0 < lookback < 10) else 5
    ref_dt = datetime.strptime(trade_date[:10], "%Y-%m-%d")
    screen_ts = int(time.time() * 1000)
    stats = {
        "contracts": 0,
        "passed": 0,
        "skipped_no_underlying": 0,
        "trade_date": trade_date,
        "lookback_days": lookback,
        "avg_mode": "traded" if avg_by_traded_days else "calendar",
    }
    total = len(all_contracts)

    for idx, c in enumerate(all_contracts, start=1):
        oid = str(c["option_id"])
        symbol = c["symbol"]
        otype = "P" if str(c["option_type"] or "C").upper().startswith("P") else "C"

        try:
            exp_dt = datetime.strptime(_clean_date(c["expiry"])[:10], "%Y-%m-%d")
            days_to_maturity = (exp_dt - ref_dt).days
        except ValueError:
            days_to_maturity = 0

        if respect_underlying_screen and passed_underlyings and c["underlying"] not in passed_underlyings:
            stats["skipped_no_underlying"] += 1
            stats["contracts"] += 1
            _upsert_contract_screen(
                con, option_id=oid, symbol=symbol, underlying=c["underlying"], underlying_id=c["underlying_id"],
                option_type=otype, expiry=c["expiry"], strike=c["strike"], trade_date=trade_date,
                mean_volume=0, median_volume=0, mean_trade_count=0, mean_trade_value=0,
                liquidity_stability=0, liquidity_score=0, volume_cv=999, sigma_price=0,
                days_to_maturity=max(days_to_maturity, 0), is_new=0, passed=0, reason="underlying_failed", stage="initial",
                active_days=0, total_days=0, cal_days=0, lookback_days=lookback,
                avg_mode=stats["avg_mode"], last_price=_to_float(c["last_price"]), fetched_at=screen_ts,
            )
            continue

        if idx % 50 == 0 or idx == total:
            print(f"[{idx}/{total}] Initial screening: {symbol}", flush=True)

        c_rows_all = [r for r in _daily_rows(con, oid) if r["trade_date"] and r["trade_date"] <= trade_date]
        u_dates_all = u_dates_cache.get(c["underlying_id"], [])

        first_c_date = c_rows_all[0]["trade_date"] if c_rows_all else ""
        start_iso = first_c_date or (u_dates_all[0] if u_dates_all else trade_date)
        if cutoff and start_iso < cutoff:
            start_iso = cutoff

        cal_dates = sorted(
            {d for d in u_dates_all if d >= start_iso}
            | {r["trade_date"] for r in c_rows_all if r["trade_date"] >= start_iso}
        )
        if lookback == 0 and len(cal_dates) > 120:
            cal_dates = cal_dates[-120:]
            start_iso = cal_dates[0]

        win_rows = [r for r in c_rows_all if start_iso <= r["trade_date"] <= trade_date]
        cal_days = _diff_cal_days(start_iso, trade_date)
        market_open_days = len(cal_dates)
        active_rows = [r for r in win_rows if _to_float(r["volume"]) > 0]
        active_days = len(active_rows)

        last_px = 0.0
        for r in reversed(c_rows_all):
            last_px = _to_float(r.get("last_price")) or _to_float(r["close_price"])
            if last_px > 0:
                break
        if last_px <= 0:
            last_px = _to_float(c["last_price"]) or _to_float(c["close_price"])

        if market_open_days < min_hist and active_days < 1:
            stats["contracts"] += 1
            _upsert_contract_screen(
                con, option_id=oid, symbol=symbol, underlying=c["underlying"], underlying_id=c["underlying_id"],
                option_type=otype, expiry=c["expiry"], strike=c["strike"], trade_date=trade_date,
                mean_volume=0, median_volume=0, mean_trade_count=0, mean_trade_value=0,
                liquidity_stability=0, liquidity_score=0, volume_cv=999, sigma_price=0,
                days_to_maturity=max(days_to_maturity, 0), is_new=0, passed=0, reason="short_history", stage="initial",
                active_days=0, total_days=market_open_days, cal_days=cal_days, lookback_days=lookback,
                avg_mode=stats["avg_mode"], last_price=last_px, fetched_at=screen_ts,
            )
            continue

        is_new_contract = market_open_days < min_hist and active_days >= 1
        stability = active_days / market_open_days if market_open_days > 0 else 0.0

        sum_vol = sum(_to_float(r["volume"]) for r in active_rows)
        sum_trd = sum(_to_int(r["trade_count"]) for r in active_rows)
        sum_val = sum(_to_float(r["trade_value"]) for r in active_rows)

        denom = max(1, active_days) if avg_by_traded_days else cal_days
        mean_vol = (sum_vol / denom) if active_days > 0 else 0.0
        mean_trades = (sum_trd / denom) if active_days > 0 else 0.0
        mean_value = (sum_val / denom) if active_days > 0 else 0.0
        val_m_toman = mean_value / 1e7

        series_vols = (
            [_to_float(r["volume"]) for r in active_rows]
            if avg_by_traded_days
            else [_to_float(r["volume"]) for r in active_rows] + [0.0] * max(0, cal_days - active_days)
        )
        median_vol = statistics.median(series_vols) if series_vols else 0.0
        cv = (statistics.pstdev(series_vols) / mean_vol) if (mean_vol > 0 and series_vols) else 999.0
        score = compute_liquidity_score(mean_vol, mean_trades, mean_value, stability, median_vol)

        # نوسان قیمت قرارداد فقط از روزهای معامله‌دار حساب می‌شود تا روزهای بدون معامله عدد σ را به‌غلط کوچک نکنند
        closes = [_to_float(r["close_price"]) for r in active_rows if _to_float(r["close_price"]) > 0]
        if len(closes) < 2 and active_days >= 1:
            closes = [
                _to_float(r["close_price"])
                for r in c_rows_all
                if _to_float(r["volume"]) > 0 and _to_float(r["close_price"]) > 0
            ]
        if len(closes) >= 2:
            rets = [
                (closes[i] - closes[i - 1]) / closes[i - 1]
                for i in range(1, len(closes))
                if closes[i - 1] > 0
            ]
            sigma = statistics.pstdev(rets) if len(rets) > 1 else 0.0
        else:
            sigma = 0.0

        reasons = []
        if days_to_maturity <= 0:
            reasons.append("expired")
        elif min_days > 0 and days_to_maturity < min_days:
            reasons.append("near_expiry")
        if mean_vol < min_volume:
            reasons.append("low_volume")
        if mean_trades < min_trades:
            reasons.append("low_trades")
        if min_value > 0 and val_m_toman < min_value:
            reasons.append("low_value")
        if not is_new_contract:
            if stability < min_stability:
                reasons.append("unstable")
            if sigma < min_sigma:
                reasons.append("low_sigma")
            if score < min_score:
                reasons.append("low_score")

        ok = len(reasons) == 0
        reason_str = "new_contract" if (ok and is_new_contract) else ",".join(reasons)
        stats["passed"] += 1 if ok else 0
        stats["contracts"] += 1

        _upsert_contract_screen(
            con, option_id=oid, symbol=symbol, underlying=c["underlying"], underlying_id=c["underlying_id"],
            option_type=otype, expiry=c["expiry"], strike=c["strike"], trade_date=trade_date,
            mean_volume=mean_vol, median_volume=median_vol, mean_trade_count=mean_trades,
            mean_trade_value=mean_value, liquidity_stability=stability, liquidity_score=score,
            volume_cv=cv, sigma_price=sigma, days_to_maturity=max(days_to_maturity, 0),
            is_new=1 if is_new_contract else 0,
            passed=1 if ok else 0, reason=reason_str, stage="initial",
            active_days=active_days, total_days=market_open_days, cal_days=cal_days,
            lookback_days=lookback, avg_mode=stats["avg_mode"], last_price=last_px, fetched_at=screen_ts,
        )

    con.commit()
    con.close()
    print(
        f"Initial contract screening done. total={stats['contracts']}, "
        f"passed={stats['passed']}, skipped_no_underlying={stats['skipped_no_underlying']}, "
        f"date={trade_date}"
    )
    return stats


# ============================================================
# غربال ثانویه قرارداد (با order_books)
# ============================================================

def screen_contracts_secondary(
    db_path="optionyar.db",
    trade_date=None,
    max_spread_rel=0.05,
    max_p95_spread=0.10,
    min_depth=10,
):
    con = connect(db_path)
    if trade_date is None:
        trade_date = _latest_market_date(con)

    initial_passed = [
        dict(r)
        for r in con.execute(
            """SELECT * FROM contract_screen
            WHERE trade_date=? AND stage='initial' AND passed=1""",
            (trade_date,),
        ).fetchall()
    ]

    stats = {"contracts": len(initial_passed), "passed": 0, "no_book": 0, "trade_date": trade_date}
    total = len(initial_passed)

    for idx, c in enumerate(initial_passed, start=1):
        oid = c["option_id"]
        symbol = c["symbol"]
        if idx % 10 == 0 or idx == total:
            print(f"[{idx}/{total}] Secondary screening: {symbol}", flush=True)

        book_rows = con.execute(
            """SELECT bid_price, ask_price, bid_volume, ask_volume
            FROM order_books WHERE option_id=? AND level=1
              AND bid_price>0 AND ask_price>0""",
            (oid,),
        ).fetchall()

        if not book_rows:
            stats["no_book"] += 1
            reasons = c["reason"] or ""
            if "no_order_book" not in reasons:
                reasons = (reasons + ",no_order_book").strip(",")
            con.execute(
                """UPDATE contract_screen
                SET mean_spread_rel=1.0, p95_spread_rel=1.0,
                    mean_bid_vol=0, mean_ask_vol=0,
                    passed=0, reason=?, stage='secondary'
                WHERE option_id=? AND trade_date=?""",
                (reasons, oid, trade_date),
            )
            continue

        spreads = [
            (_to_float(r["ask_price"]) - _to_float(r["bid_price"]))
            / ((_to_float(r["ask_price"]) + _to_float(r["bid_price"])) / 2.0)
            for r in book_rows
        ]
        mean_spread_rel = statistics.mean(spreads)
        p95_spread_rel = (
            sorted(spreads)[int(len(spreads) * 0.95)]
            if len(spreads) >= 20
            else max(spreads)
        )
        mean_bid_vol = statistics.mean([_to_int(r["bid_volume"]) for r in book_rows])
        mean_ask_vol = statistics.mean([_to_int(r["ask_volume"]) for r in book_rows])

        reasons = [r for r in (c["reason"] or "").split(",") if r]
        if mean_spread_rel > max_spread_rel:
            reasons.append("wide_spread")
        if p95_spread_rel > max_p95_spread:
            reasons.append("wide_p95_spread")
        if mean_bid_vol < min_depth:
            reasons.append("thin_bid")
        if mean_ask_vol < min_depth:
            reasons.append("thin_ask")
        ok = len(reasons) == 0

        stats["passed"] += 1 if ok else 0

        con.execute(
            """UPDATE contract_screen
            SET mean_spread_rel=?, p95_spread_rel=?,
                mean_bid_vol=?, mean_ask_vol=?,
                passed=?, reason=?, stage='secondary'
            WHERE option_id=? AND trade_date=?""",
            (
                mean_spread_rel, p95_spread_rel,
                mean_bid_vol, mean_ask_vol,
                1 if ok else 0,
                ",".join(reasons),
                oid, trade_date,
            ),
        )

    con.commit()
    con.close()
    print(
        f"Secondary contract screening done. total={stats['contracts']}, "
        f"passed={stats['passed']}, no_book={stats['no_book']}, date={trade_date}"
    )
    return stats


# ============================================================
# محاسبهٔ IV و گریک‌ها (بلک-شولز برای کال و پوت)
# ============================================================

def _norm_cdf(x):
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def _norm_pdf(x):
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def _bs_greeks(option_type, S, K, T, r, sigma):
    if T <= 0 or sigma <= 0 or S <= 0 or K <= 0:
        return None
    sq_t = math.sqrt(T)
    d1 = (math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sq_t)
    d2 = d1 - sigma * sq_t
    df = math.exp(-r * T)
    gamma = _norm_pdf(d1) / (S * sigma * sq_t)
    vega = S * _norm_pdf(d1) * sq_t
    if str(option_type).upper().startswith("P"):
        price = K * df * _norm_cdf(-d2) - S * _norm_cdf(-d1)
        delta = _norm_cdf(d1) - 1.0
        theta = (-S * _norm_pdf(d1) * sigma / (2.0 * sq_t) + r * K * df * _norm_cdf(-d2)) / 365.0
    else:
        price = S * _norm_cdf(d1) - K * df * _norm_cdf(d2)
        delta = _norm_cdf(d1)
        theta = (-S * _norm_pdf(d1) * sigma / (2.0 * sq_t) - r * K * df * _norm_cdf(d2)) / 365.0
    return {"price": price, "delta": delta, "gamma": gamma, "theta": theta, "vega": vega}


def _implied_vol(option_type, market_price, S, K, T, r=0.30, tol=1e-4, max_iter=100):
    if market_price <= 0 or S <= 0 or K <= 0 or T <= 0:
        return None
    # قیمت خارج از کران‌های بدون آربیتراژ ریشه‌ی IV ندارد (قبلاً عدد بی‌معنی نزدیک ۵ یا ۰ برمی‌گشت)
    df = math.exp(-r * T)
    is_put = str(option_type).upper().startswith("P")
    lower = max(K * df - S, 0.0) if is_put else max(S - K * df, 0.0)
    upper = K * df if is_put else S
    if market_price < lower - tol or market_price > upper + tol:
        return None
    lo, hi = 1e-4, 5.0
    for _ in range(max_iter):
        mid = 0.5 * (lo + hi)
        g = _bs_greeks(option_type, S, K, T, r, mid)
        if g is None:
            return None
        diff = g["price"] - market_price
        if abs(diff) < tol:
            return mid
        if diff > 0:
            hi = mid
        else:
            lo = mid
    mid = 0.5 * (lo + hi)
    g = _bs_greeks(option_type, S, K, T, r, mid)
    # اگر همگرا نشد (مثلاً قیمت خیلی کم‌ارزش)، نتیجه‌ی نامعتبر نگردان
    if g is None or abs(g["price"] - market_price) > max(1.0, 0.01 * market_price):
        return None
    return mid


def compute_metrics_for_passed(
    db_path="optionyar.db",
    trade_date=None,
    risk_free=0.30,
    use_daily_fallback=True,
):
    """محاسبهٔ IV و گریک‌ها برای قراردادهای passed=1 (کال و پوت). نتیجه در contract_metrics."""
    con = connect(db_path)
    if trade_date is None:
        row = con.execute("SELECT MAX(trade_date) AS d FROM contract_screen").fetchone()
        trade_date = row["d"] if row and row["d"] else _latest_market_date(con)

    rf = float(risk_free)
    if rf > 1.0:
        rf = rf / 100.0

    passed = [
        dict(r)
        for r in con.execute(
            """SELECT cs.*, c.multiplier, COALESCE(cs.option_type, c.option_type, 'C') AS otype
            FROM contract_screen cs
            JOIN contracts c ON c.option_id=cs.option_id
            WHERE cs.trade_date=? AND cs.passed=1""",
            (trade_date,),
        ).fetchall()
    ]

    stats = {"contracts": len(passed), "computed": 0, "skipped": 0, "trade_date": trade_date}
    total = len(passed)
    ref_dt = datetime.strptime(trade_date[:10], "%Y-%m-%d")

    for idx, c in enumerate(passed, start=1):
        oid = c["option_id"]
        symbol = c["symbol"]
        otype = "P" if str(c.get("otype") or "C").upper().startswith("P") else "C"
        if idx % 20 == 0 or idx == total:
            print(f"[{idx}/{total}] Computing IV/greeks for {symbol}", flush=True)

        urow = con.execute(
            """SELECT last_price, close_price FROM daily_prices
            WHERE stock_id=? AND trade_date<=?
            ORDER BY trade_date DESC LIMIT 1""",
            (c["underlying_id"], trade_date),
        ).fetchone()
        # قیمت پایه همان «آخرین قیمت» است (هم‌سو با بلک-شولز برنامه)؛ در نبود آن قیمت پایانی
        S = (_to_float(urow["last_price"]) or _to_float(urow["close_price"])) if urow else 0.0
        if S <= 0:
            stats["skipped"] += 1
            continue

        K = _to_float(c["strike"])
        try:
            exp_dt = datetime.strptime(_clean_date(c["expiry"])[:10], "%Y-%m-%d")
            T = max((exp_dt - ref_dt).days / 365.0, 1e-4)
        except ValueError:
            stats["skipped"] += 1
            continue

        mid_row = con.execute(
            """SELECT (bid_price + ask_price) / 2.0 AS mid
            FROM order_books
            WHERE option_id=? AND level=1 AND bid_price>0 AND ask_price>0 AND trade_date<=?
            ORDER BY trade_date DESC, time_int DESC, id DESC LIMIT 1""",
            (oid, trade_date),
        ).fetchone()
        mid = _to_float(mid_row["mid"]) if mid_row else 0.0

        if mid <= 0 and use_daily_fallback:
            drow = con.execute(
                """SELECT last_price, close_price FROM daily_prices
                WHERE stock_id=? AND trade_date<=? ORDER BY trade_date DESC LIMIT 1""",
                (oid, trade_date),
            ).fetchone()
            if drow:
                mid = _to_float(drow["last_price"]) or _to_float(drow["close_price"])

        if mid <= 0:
            stats["skipped"] += 1
            continue

        iv = _implied_vol(otype, mid, S, K, T, rf)
        if iv is None:
            stats["skipped"] += 1
            continue

        g = _bs_greeks(otype, S, K, T, rf, iv)
        if g is None:
            stats["skipped"] += 1
            continue

        con.execute(
            """INSERT OR REPLACE INTO contract_metrics
            (option_id,trade_date,iv,delta,gamma,theta,vega,moneyness)
            VALUES(?,?,?,?,?,?,?,?)""",
            (oid, trade_date, iv, g["delta"], g["gamma"], g["theta"], g["vega"], S / K),
        )
        stats["computed"] += 1

    con.commit()
    con.close()
    print(
        f"Metrics computed. contracts={stats['contracts']}, computed={stats['computed']}, "
        f"skipped={stats['skipped']}, date={trade_date}"
    )
    return stats


# ============================================================
# خط لولهٔ کامل و خروجی CSV
# ============================================================

def run_screening_pipeline(
    client,
    db_path="optionyar.db",
    trade_date=None,
    initial_thresholds=None,
    secondary_thresholds=None,
    history_range=None,
    intraday_date=None,
    incremental_ohlcv=True,
    risk_free=0.30,
    prune_daily=True,
    save_raw=False,
):
    """خط لوله‌ی کامل بعد از بازار: زنجیره → OHLCV → غربال سهم پایه → غربال اولیه قراردادها → (اختیاری: ریزمعاملات
    و غربال ثانویه) → IV/گریک → بایگانی. غربال ثانویه فقط وقتی اجرا می‌شود که ریزمعاملات دریافت شده باشد؛ در غیر
    این صورت همه‌ی قراردادهای بدون دفتر سفارش به‌اشتباه رد می‌شدند."""
    initial_thresholds = initial_thresholds or {}
    secondary_thresholds = secondary_thresholds or {}
    summary = {}

    summary["chain"] = build_chain_from_market_watch(client, db_path, auto_archive=False, save_raw=save_raw)
    summary["ohlcv"] = fetch_ohlcv_for_all(client, db_path, incremental=incremental_ohlcv, save_raw=save_raw)

    u_kwargs = {
        k: v
        for k, v in initial_thresholds.items()
        if k in ("lookback_days", "avg_by_traded_days", "min_stability", "min_sigma", "max_sigma", "low_percentile")
    }
    if "u_min_volume" in initial_thresholds:
        u_kwargs["min_volume"] = initial_thresholds["u_min_volume"]
    if "u_min_trades" in initial_thresholds:
        u_kwargs["min_trades"] = initial_thresholds["u_min_trades"]
    summary["underlyings"] = screen_underlyings(
        db_path,
        trade_date,
        **u_kwargs,
    )
    screen_date = summary["underlyings"]["trade_date"]
    summary["contracts_initial"] = screen_contracts_initial(
        db_path,
        screen_date,
        **{
            k: v
            for k, v in initial_thresholds.items()
            if k in (
                "lookback_days", "avg_by_traded_days",
                "min_volume", "min_trades", "min_value", "min_stability",
                "min_score", "min_sigma", "min_days", "option_types", "respect_underlying_screen",
            )
        },
    )

    did_intraday = False
    if history_range:
        start, end = history_range
        summary["history"] = ingest_history_range_for_passed(client, start, end, db_path)
        did_intraday = True
    elif intraday_date:
        summary["intraday"] = ingest_day_for_passed(client, intraday_date, db_path, screen_date=screen_date)
        did_intraday = True

    if did_intraday:
        summary["contracts_secondary"] = screen_contracts_secondary(
            db_path,
            screen_date,
            **{
                k: v
                for k, v in secondary_thresholds.items()
                if k in ("max_spread_rel", "max_p95_spread", "min_depth")
            },
        )
    else:
        summary["contracts_secondary"] = {"skipped": True, "reason": "no intraday data fetched"}

    summary["metrics"] = compute_metrics_for_passed(db_path, screen_date, risk_free=risk_free)
    summary["archive"] = archive_expired(db_path, prune_daily=prune_daily)
    return summary


def export_screen_csv(output_path, trade_date=None, db_path="optionyar.db"):
    con = connect(db_path)
    if trade_date is None:
        row = con.execute("SELECT MAX(trade_date) AS d FROM contract_screen").fetchone()
        trade_date = row["d"] if row and row["d"] else None

    if trade_date is None:
        con.close()
        print("No screening data available for export.")
        return 0

    underlying_rows = [
        dict(r)
        for r in con.execute(
            "SELECT * FROM underlying_screen WHERE trade_date=?", (trade_date,)
        ).fetchall()
    ]
    contract_rows = [
        dict(r)
        for r in con.execute(
            "SELECT * FROM contract_screen WHERE trade_date=? ORDER BY liquidity_score DESC, mean_trade_count DESC",
            (trade_date,),
        ).fetchall()
    ]
    con.close()

    fieldnames = ["level", "trade_date"]
    for r in underlying_rows + contract_rows:
        for k in r.keys():
            if k not in fieldnames:
                fieldnames.append(k)

    count = 0
    with open(output_path, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in underlying_rows:
            writer.writerow({"level": "underlying", **r})
            count += 1
        for r in contract_rows:
            writer.writerow({"level": "contract", **r})
            count += 1

    print(f"Exported {count} rows to {output_path} for date {trade_date}")
    return count


# ============================================================
# بک‌تست Bull Call Spread (حفظ سازگاری کامل)
# ============================================================

def _book_rows(con, option_id, date_str, max_age_seconds=10):
    rows = con.execute(
        """SELECT time_int,bid_price,bid_volume,ask_price,ask_volume
        FROM order_books WHERE option_id=? AND trade_date=? AND level=1
        ORDER BY time_int,id""",
        (option_id, date_str),
    ).fetchall()
    out = []
    for r in rows:
        t = int(r["time_int"])
        hhmmss = f"{t:06d}"
        try:
            sec = int(hhmmss[0:2]) * 3600 + int(hhmmss[2:4]) * 60 + int(hhmmss[4:6])
        except ValueError:
            continue
        out.append(
            {
                "sec": sec,
                "time_int": t,
                "bid": float(r["bid_price"] or 0),
                "bid_vol": int(r["bid_volume"] or 0),
                "ask": float(r["ask_price"] or 0),
                "ask_vol": int(r["ask_volume"] or 0),
            }
        )
    return out


def _latest_at(rows, sec, max_age):
    chosen = None
    for r in rows:
        if r["sec"] <= sec:
            chosen = r
        else:
            break
    if chosen is None or sec - chosen["sec"] > max_age:
        return None
    return chosen


def valid_pairs(contracts):
    pairs = []
    for long_c in contracts:
        for short_c in contracts:
            if (
                long_c["option_id"] != short_c["option_id"]
                and long_c["underlying"] == short_c["underlying"]
                and long_c["expiry"] == short_c["expiry"]
                and long_c["option_type"] == "C"
                and short_c["option_type"] == "C"
                and long_c["strike"] < short_c["strike"]
                and long_c["multiplier"] == short_c["multiplier"]
            ):
                pairs.append((long_c, short_c))
    return pairs


def run_backtest(
    underlying,
    expiry,
    date_str,
    settlement_price=None,
    target_pct=0.60,
    initial_qty=1,
    max_quote_age=10,
    entry_fee_per_spread=0.0,
    exit_fee_per_spread=0.0,
    db_path="optionyar.db",
):
    con = connect(db_path)
    contracts = [
        dict(r)
        for r in con.execute(
            "SELECT * FROM contracts WHERE underlying=? AND expiry=? AND option_type='C'",
            (underlying, expiry),
        ).fetchall()
    ]
    pairs = valid_pairs(contracts)
    all_positions = []
    for long_c, short_c in pairs:
        lb = _book_rows(con, long_c["option_id"], date_str)
        sb = _book_rows(con, short_c["option_id"], date_str)
        if not lb or not sb:
            continue
        times = sorted({x["sec"] for x in lb} | {x["sec"] for x in sb})
        for entry_sec in times:
            lq = _latest_at(lb, entry_sec, max_quote_age)
            sq = _latest_at(sb, entry_sec, max_quote_age)
            if not lq or not sq or lq["ask"] <= 0 or sq["bid"] <= 0:
                continue
            debit = lq["ask"] - sq["bid"]
            width = short_c["strike"] - long_c["strike"]
            max_profit = (width - debit) * long_c["multiplier"]
            if max_profit <= 0:
                continue
            target = target_pct * max_profit
            pos_id = str(uuid.uuid4())
            remaining = int(initial_qty)
            realized = 0.0
            con.execute(
                """INSERT OR IGNORE INTO positions
                (position_id,underlying,expiry,trade_date,entry_time,long_id,short_id,
                 long_symbol,short_symbol,long_strike,short_strike,multiplier,entry_debit,
                 initial_qty,remaining_qty,max_profit,target_profit,entry_cost,fees_entry,status)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    pos_id, underlying, expiry, date_str, lq["time_int"],
                    long_c["option_id"], short_c["option_id"], long_c["symbol"], short_c["symbol"],
                    long_c["strike"], short_c["strike"], long_c["multiplier"],
                    debit, initial_qty, initial_qty, max_profit, target,
                    debit * long_c["multiplier"] * initial_qty,
                    entry_fee_per_spread * initial_qty, "OPEN",
                ),
            )
            for sec in times:
                if sec <= entry_sec or remaining < 1:
                    continue
                lx = _latest_at(lb, sec, max_quote_age)
                sx = _latest_at(sb, sec, max_quote_age)
                if not lx or not sx or lx["bid"] <= 0 or sx["ask"] <= 0:
                    continue
                executable = min(remaining, lx["bid_vol"], sx["ask_vol"])
                if executable < 1:
                    continue
                exit_value = (lx["bid"] - sx["ask"]) * long_c["multiplier"]
                net_per_spread = exit_value - debit * long_c["multiplier"] - entry_fee_per_spread - exit_fee_per_spread
                if net_per_spread >= target:
                    qty = int(executable)
                    net = net_per_spread * qty
                    con.execute(
                        """INSERT INTO exit_events
                        (position_id,exit_time,quantity,long_bid,short_ask,gross_value,net_profit,fees_exit)
                        VALUES(?,?,?,?,?,?,?,?)""",
                        (
                            pos_id, lx["time_int"], qty, lx["bid"], sx["ask"],
                            exit_value * qty, net, exit_fee_per_spread * qty,
                        ),
                    )
                    remaining -= qty
                    realized += net
            con.execute(
                "UPDATE positions SET remaining_qty=?,status=? WHERE position_id=?",
                (remaining, "PARTIALLY_CLOSED" if remaining < initial_qty else "OPEN", pos_id),
            )
            if settlement_price is not None:
                payoff = (
                    max(settlement_price - long_c["strike"], 0)
                    - max(settlement_price - short_c["strike"], 0)
                ) * long_c["multiplier"]
                remaining_pnl = (payoff - debit * long_c["multiplier"] - entry_fee_per_spread) * remaining
                total = realized + remaining_pnl
                con.execute(
                    """INSERT OR REPLACE INTO settlements
                    (position_id,settlement_price,payoff_per_spread,remaining_pnl,total_realized,total_pnl)
                    VALUES(?,?,?,?,?,?)""",
                    (pos_id, settlement_price, payoff, remaining_pnl, realized, total),
                )
            all_positions.append(pos_id)
    con.commit()
    count = len(all_positions)
    con.close()
    return {"pairs": len(pairs), "positions": count}


def export_report(output_path, db_path="optionyar.db"):
    con = connect(db_path)
    rows = con.execute(
        """
        SELECT p.*, COALESCE(SUM(e.quantity),0) AS exited_qty,
               COALESCE(SUM(e.net_profit),0) AS realized_profit,
               s.settlement_price,s.remaining_pnl,s.total_pnl
        FROM positions p LEFT JOIN exit_events e ON e.position_id=p.position_id
        LEFT JOIN settlements s ON s.position_id=p.position_id
        GROUP BY p.position_id ORDER BY p.trade_date,p.entry_time
        """
    ).fetchall()
    if rows:
        with open(output_path, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=rows[0].keys())
            w.writeheader()
            for r in rows:
                w.writerow(dict(r))
    con.close()
    return len(rows)
