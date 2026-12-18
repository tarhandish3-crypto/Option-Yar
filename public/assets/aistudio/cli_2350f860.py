# -*- coding: utf-8 -*-
"""OptionYar CLI + interactive menu for VS Code (v0.7.6)."""

import argparse
import json
import sys

from optionyar.db import initialize
from optionyar.tsetmc import TSETMCClient
from optionyar.engine import (
    archive_expired,
    build_chain_from_market_watch,
    compute_metrics_for_passed,
    export_screen_csv,
    fetch_ohlcv_for_all,
    ingest_day_for_passed,
    ingest_history_range_for_passed,
    run_screening_pipeline,
    screen_contracts_initial,
    screen_contracts_secondary,
    screen_underlyings,
)


def ask(prompt, default=None, required=True):
    suffix = f" [{default}]" if default not in (None, "") else ""
    while True:
        value = input(f"{prompt}{suffix}: ").strip()
        if not value and default is not None:
            value = str(default)
        if value or not required:
            return value
        print("This field is required.")


def ask_int(prompt, default):
    while True:
        try:
            return int(ask(prompt, default))
        except ValueError:
            print("Please enter a valid integer.")


def ask_float(prompt, default=None, required=True):
    while True:
        value = ask(prompt, default, required)
        if value == "" and not required:
            return None
        try:
            return float(value)
        except ValueError:
            print("Please enter a valid number.")


def print_json(data):
    print(json.dumps(data, ensure_ascii=False, indent=2))


def interactive_menu(db_path):
    """Interactive mode with synced OptionYar v0.7.6 menu."""
    while True:
        print("\n" + "=" * 62)
        print("                 OptionYar v0.7.6 | Main Menu")
        print("=" * 62)
        print(f"Database: {db_path}")
        print("1) Fetch option chain (Calls + Puts -> contracts + auto archive)")
        print("2) Fetch daily OHLCV — Full (daily_prices)")
        print("3) Fetch daily OHLCV — Incremental (only missing/stale)")
        print("4) Initial screening (liquidity_score, trades, value, stability, sigma)")
        print("5) Fetch intraday trades & order books (passed=1 only)")
        print("6) Fetch intraday history range (passed=1 only)")
        print("7) Secondary screening (spread, depth)")
        print("8) Compute IV & Greeks (Calls + Puts, passed=1 only)")
        print("9) Export screening results to CSV")
        print("10) Archive expired contracts (optionally prune their daily_prices)")
        print("0) Exit")
        choice = input("\nSelect an option: ").strip()

        try:
            if choice == "1":
                initialize(db_path)
                result = build_chain_from_market_watch(TSETMCClient(), db_path)
                print_json(result)

            elif choice == "2":
                initialize(db_path)
                result = fetch_ohlcv_for_all(TSETMCClient(), db_path, incremental=False)
                print_json(result)

            elif choice == "3":
                initialize(db_path)
                result = fetch_ohlcv_for_all(TSETMCClient(), db_path, incremental=True)
                print_json(result)

            elif choice == "4":
                initialize(db_path)
                date_str = ask("Screening date (empty = latest in DB)", "", required=False) or None
                lookback_days = ask_int("Lookback window in calendar days (30=monthly, 0=all)", 30)
                avg_choice = ask("Averaging basis: traded (only traded days) or calendar", "traded").lower()
                avg_by_traded = not avg_choice.startswith("c")
                opt_types = ask("Option types (ALL / C / P)", "ALL").upper()
                u_min_vol = ask_float("Minimum underlying average volume", 50000.0)
                u_min_trd = ask_float("Minimum underlying average trade count", 20.0)
                min_vol = ask_int("Minimum average contract volume", 100)
                min_trd = ask_int("Minimum average trade count", 5)
                min_val = ask_float("Minimum daily value in Million Toman (0 = off)", 0.0)
                min_stab = ask_float("Minimum liquidity stability (0..1)", 0.5)
                min_score = ask_float("Minimum liquidity score (0..100)", 40.0)
                min_sig = ask_float("Minimum contract sigma", 0.005)
                min_days = ask_int("Minimum days to maturity (0 = off)", 0)

                u_result = screen_underlyings(
                    db_path,
                    date_str,
                    lookback_days=lookback_days,
                    avg_by_traded_days=avg_by_traded,
                    min_volume=u_min_vol,
                    min_trades=u_min_trd,
                    low_percentile=0.0,
                )
                c_result = screen_contracts_initial(
                    db_path,
                    u_result.get("trade_date") or date_str,
                    lookback_days=lookback_days,
                    avg_by_traded_days=avg_by_traded,
                    min_volume=min_vol,
                    min_trades=min_trd,
                    min_value=min_val,
                    min_stability=min_stab,
                    min_score=min_score,
                    min_sigma=min_sig,
                    min_days=min_days,
                    option_types=opt_types,
                )
                print_json({"underlyings": u_result, "contracts_initial": c_result})

            elif choice == "5":
                initialize(db_path)
                date_str = ask("Trade date (YYYY-MM-DD)")
                result = ingest_day_for_passed(TSETMCClient(), date_str, db_path)
                print_json(result)

            elif choice == "6":
                initialize(db_path)
                start = ask("Start date (YYYY-MM-DD)")
                end = ask("End date (YYYY-MM-DD)")
                result = ingest_history_range_for_passed(TSETMCClient(), start, end, db_path)
                print_json(result)

            elif choice == "7":
                initialize(db_path)
                date_str = ask("Screening date (empty = latest in DB)", "", required=False) or None
                max_spr = ask_float("Maximum mean relative spread", 0.05)
                max_p95 = ask_float("Maximum P95 relative spread", 0.10)
                min_dep = ask_int("Minimum bid/ask depth", 10)
                result = screen_contracts_secondary(
                    db_path, date_str,
                    max_spread_rel=max_spr, max_p95_spread=max_p95, min_depth=min_dep,
                )
                print_json(result)

            elif choice == "8":
                initialize(db_path)
                date_str = ask("Screening date (empty = latest in DB)", "", required=False) or None
                rf = ask_float("Risk-free rate (e.g. 0.30 or 30)", 0.30)
                result = compute_metrics_for_passed(db_path, date_str, risk_free=rf)
                print_json(result)

            elif choice == "9":
                initialize(db_path)
                out_path = ask("Output CSV path", "optionyar_screen.csv")
                date_str = ask("Screening date (empty = latest)", "", required=False) or None
                n = export_screen_csv(out_path, date_str, db_path)
                print_json({"exported_rows": n, "file": out_path})

            elif choice == "10":
                initialize(db_path)
                prune = not ask("Delete daily_prices of expired contracts to keep the DB small? (Y/n)", "Y").lower().startswith("n")
                result = archive_expired(db_path, prune_daily=prune)
                print_json(result)

            elif choice == "0":
                print("Goodbye.")
                break

            else:
                print("Invalid choice.")

        except Exception as exc:
            print(f"Error: {exc}")


def main(argv=None):
    parser = argparse.ArgumentParser(description="OptionYar CLI (v0.7.6)")
    parser.add_argument("--db", default="optionyar.db", help="Path to shared SQLite optionyar.db")
    parser.add_argument(
        "command",
        nargs="?",
        choices=[
            "menu", "chain", "ohlcv", "ohlcv-inc", "screen-initial",
            "screen-secondary", "metrics", "archive", "export-csv", "pipeline",
        ],
        default="menu",
    )
    parser.add_argument("--date", default=None)
    parser.add_argument("--lookback", type=int, default=30, help="Lookback window in calendar days (30=monthly, 0=all)")
    parser.add_argument("--avg-mode", choices=["traded", "calendar"], default="traded", help="Average denominator: traded (only traded days) or calendar")
    parser.add_argument("--u-min-vol", type=float, default=50000.0, help="Minimum underlying average daily volume (default: 50000)")
    parser.add_argument("--u-min-trades", type=float, default=20.0, help="Minimum underlying average daily trades (default: 20)")
    parser.add_argument("--out", default="optionyar_screen.csv")
    parser.add_argument("--risk-free", type=float, default=0.30, help="Risk-free rate for IV/Greeks (0.30 or 30)")
    parser.add_argument("--no-prune", action="store_true", help="archive/pipeline: KEEP daily_prices of expired contracts (default: delete them)")
    parser.add_argument("--save-raw", action="store_true", help="Keep raw API payloads (makes optionyar.db much larger)")
    parser.add_argument("--intraday-date", default=None, help="pipeline: also fetch trades/order books for this date (YYYY-MM-DD) and run secondary screening")
    parser.add_argument("--full-ohlcv", action="store_true", help="pipeline: full OHLCV download instead of incremental")
    args = parser.parse_args(argv)

    initialize(args.db)
    if args.command == "menu":
        interactive_menu(args.db)
    elif args.command == "chain":
        print_json(build_chain_from_market_watch(TSETMCClient(), args.db, save_raw=args.save_raw))
    elif args.command == "ohlcv":
        print_json(fetch_ohlcv_for_all(TSETMCClient(), args.db, incremental=False, save_raw=args.save_raw))
    elif args.command == "ohlcv-inc":
        print_json(fetch_ohlcv_for_all(TSETMCClient(), args.db, incremental=True, save_raw=args.save_raw))
    elif args.command == "screen-initial":
        avg_traded = args.avg_mode == "traded"
        u = screen_underlyings(
            args.db, args.date, lookback_days=args.lookback, avg_by_traded_days=avg_traded,
            min_volume=args.u_min_vol, min_trades=args.u_min_trades, low_percentile=0.0,
        )
        c = screen_contracts_initial(
            args.db, u.get("trade_date") or args.date, lookback_days=args.lookback, avg_by_traded_days=avg_traded
        )
        print_json({"underlyings": u, "contracts_initial": c})
    elif args.command == "screen-secondary":
        print_json(screen_contracts_secondary(args.db, args.date))
    elif args.command == "metrics":
        print_json(compute_metrics_for_passed(args.db, args.date, risk_free=args.risk_free))
    elif args.command == "archive":
        print_json(archive_expired(args.db, prune_daily=not args.no_prune))
    elif args.command == "pipeline":
        # مناسب برای اجرای زمان‌بندی‌شده بعد از بازار
        rf = args.risk_free / 100.0 if args.risk_free > 1.0 else args.risk_free
        summary = run_screening_pipeline(
            TSETMCClient(),
            args.db,
            trade_date=args.date,
            initial_thresholds={"lookback_days": args.lookback, "avg_by_traded_days": args.avg_mode == "traded", "u_min_volume": args.u_min_vol, "u_min_trades": args.u_min_trades},
            intraday_date=args.intraday_date,
            incremental_ohlcv=not args.full_ohlcv,
            risk_free=rf,
            prune_daily=not args.no_prune,
            save_raw=args.save_raw,
        )
        print_json(summary)
        errs = (summary.get("ohlcv") or {}).get("errors") or []
        return 1 if errs and not (summary.get("ohlcv") or {}).get("rows") else 0
    elif args.command == "export-csv":
        print_json({"exported_rows": export_screen_csv(args.out, args.date, args.db)})


if __name__ == "__main__":
    sys.exit(main())
