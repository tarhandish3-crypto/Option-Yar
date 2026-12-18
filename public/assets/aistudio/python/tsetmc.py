# -*- coding: utf-8 -*-
"""TSETMC HTTP client for OptionYar (uses requests if installed, else urllib)."""

import json
import time
import urllib.request

try:
    import requests as _requests
except ImportError:
    _requests = None


DEFAULT_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.tsetmc.com/",
}


class TSETMCClient:
    def __init__(self, timeout=25, delay=0.12, retries=2):
        self.timeout = timeout
        self.delay = delay
        self.retries = retries
        self._sess = _requests.Session() if _requests is not None else None
        if self._sess is not None:
            self._sess.headers.update(DEFAULT_HEADERS)

    def _get_json(self, url):
        last_err = None
        for attempt in range(self.retries + 1):
            try:
                if self._sess is not None:
                    resp = self._sess.get(url, timeout=self.timeout)
                    resp.raise_for_status()
                    data = resp.json()
                else:
                    req = urllib.request.Request(url, headers=DEFAULT_HEADERS)
                    with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                if self.delay > 0:
                    time.sleep(self.delay)
                return data
            except Exception as exc:
                last_err = exc
                time.sleep(0.35 * (attempt + 1))
        raise last_err

    def option_market(self):
        url = "https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch/0"
        payload = self._get_json(url)
        rows = payload if isinstance(payload, list) else (payload.get("instrumentOptMarketWatch") or [])
        return url, payload, rows

    def daily_stock(self, stock_id):
        url = f"https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/{stock_id}/0"
        payload = self._get_json(url)
        rows = payload if isinstance(payload, list) else (payload.get("closingPriceDaily") or [])
        return url, payload, rows

    def trade_history(self, option_id, date_str):
        d = str(date_str).replace("-", "")
        url = f"https://cdn.tsetmc.com/api/Trade/GetTradeHistory/{option_id}/{d}/false"
        payload = self._get_json(url)
        rows = payload if isinstance(payload, list) else (payload.get("tradeHistory") or [])
        return url, payload, rows

    def best_limits(self, option_id, date_str):
        d = str(date_str).replace("-", "")
        url = f"https://cdn.tsetmc.com/api/BestLimits/{option_id}/{d}"
        payload = self._get_json(url)
        rows = payload if isinstance(payload, list) else (payload.get("bestLimitsHistory") or [])
        return url, payload, rows
