# -*- coding: utf-8 -*-
"""SQLite database helper & schema migrations for OptionYar (optionyar.db)."""

import sqlite3
from pathlib import Path


def connect(db_path="optionyar.db"):
    path = Path(db_path)
    if path.parent and str(path.parent) != ".":
        path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(path), timeout=30.0)
    con.row_factory = sqlite3.Row
    # فایل optionyar.db مستقیماً توسط مرورگر (افزونه) به‌صورت یک فایل کامل خوانده و بازنویسی می‌شود.
    # حالت WAL تغییرات اخیر را در فایل -wal نگه می‌دارد که مرورگر نمی‌بیند؛ بنابراین از حالت DELETE استفاده می‌شود.
    con.execute("PRAGMA busy_timeout=30000")
    con.execute("PRAGMA journal_mode=DELETE")
    con.execute("PRAGMA synchronous=NORMAL")
    con.execute("PRAGMA foreign_keys=OFF")
    return con


def _ensure_column(con, table, col_def):
    col_name = col_def.strip().split()[0]
    cols = {r["name"] for r in con.execute(f"PRAGMA table_info({table})").fetchall()}
    if col_name not in cols:
        con.execute(f"ALTER TABLE {table} ADD COLUMN {col_def}")


def initialize(db_path="optionyar.db"):
    con = connect(db_path)
    con.executescript(
        """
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
            volume REAL,
            trade_count INTEGER,
            trade_value REAL,
            raw_json TEXT,
            last_price REAL,
            fetched_at INTEGER,
            UNIQUE(stock_id, trade_date)
        );
        CREATE INDEX IF NOT EXISTS idx_daily_prices_stock_date
            ON daily_prices(stock_id, trade_date);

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
            lookback_days INTEGER,
            avg_mode TEXT,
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
            is_new INTEGER,
            passed INTEGER,
            reason TEXT,
            stage TEXT,
            active_days INTEGER,
            total_days INTEGER,
            cal_days INTEGER,
            lookback_days INTEGER,
            avg_mode TEXT,
            last_price REAL,
            fetched_at INTEGER,
            PRIMARY KEY(option_id, trade_date)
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

        CREATE INDEX IF NOT EXISTS idx_underlying_screen_date ON underlying_screen(trade_date);
        CREATE INDEX IF NOT EXISTS idx_contract_screen_date ON contract_screen(trade_date);

        -- فقط مخصوص پایتون (افزونه این جدول‌ها را نمی‌خواند): آخرین روز بازاری که هر نماد برایش بررسی شده
        CREATE TABLE IF NOT EXISTS daily_checked (
            stock_id TEXT PRIMARY KEY,
            checked_date TEXT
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

        CREATE TABLE IF NOT EXISTS positions (
            position_id TEXT PRIMARY KEY,
            underlying TEXT,
            expiry TEXT,
            trade_date TEXT,
            entry_time INTEGER,
            long_id TEXT,
            short_id TEXT,
            long_symbol TEXT,
            short_symbol TEXT,
            long_strike REAL,
            short_strike REAL,
            multiplier REAL,
            entry_debit REAL,
            initial_qty INTEGER,
            remaining_qty INTEGER,
            max_profit REAL,
            target_profit REAL,
            entry_cost REAL,
            fees_entry REAL,
            status TEXT
        );

        CREATE TABLE IF NOT EXISTS exit_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            position_id TEXT,
            exit_time INTEGER,
            quantity INTEGER,
            long_bid REAL,
            short_ask REAL,
            gross_value REAL,
            net_profit REAL,
            fees_exit REAL
        );

        CREATE TABLE IF NOT EXISTS settlements (
            position_id TEXT PRIMARY KEY,
            settlement_price REAL,
            payoff_per_spread REAL,
            remaining_pnl REAL,
            total_realized REAL,
            total_pnl REAL
        );
        """
    )

    # Safe forward migrations for older optionyar.db files
    for col in ("last_price REAL", "close_price REAL", "last_date TEXT", "fetched_at INTEGER"):
        _ensure_column(con, "contracts", col)
    for col in (
        "option_type TEXT",
        "median_volume REAL",
        "mean_trade_value REAL",
        "liquidity_score REAL",
        "active_days INTEGER",
        "total_days INTEGER",
        "cal_days INTEGER",
        "lookback_days INTEGER",
        "avg_mode TEXT",
        "last_price REAL",
        "is_new INTEGER",
        "fetched_at INTEGER",
    ):
        _ensure_column(con, "contract_screen", col)
    for col in (
        "active_days INTEGER",
        "total_days INTEGER",
        "cal_days INTEGER",
        "lookback_days INTEGER",
        "avg_mode TEXT",
        "fetched_at INTEGER",
    ):
        _ensure_column(con, "underlying_screen", col)
    for col in ("last_price REAL", "fetched_at INTEGER"):
        _ensure_column(con, "daily_prices", col)

    con.commit()
    con.close()
    return db_path
