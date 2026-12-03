# -*- coding: utf-8 -*-
"""
中国法定节假日与调休上班日服务：
1. 自动从公开 API（holiday-cn / timor.tech）拉取目标年份数据；
2. 缓存到本地 data/holidays.json，跨年自动追加；
3. 内置 2026 / 2027 年国务院办公厅放假调休表作为离线兜底。
"""

from __future__ import annotations

import json
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

DATA_DIR = Path(__file__).resolve().parent / "data"
HOLIDAY_CACHE_PATH = DATA_DIR / "holidays.json"

# 离线兜底：2026 / 2027 年国务院法定节假日与调休
BUILTIN_FALLBACK: Dict[str, Dict[str, Dict[str, Any]]] = {
    "2026": {
        "2026-01-01": {"name": "元旦", "is_off": True},
        "2026-01-02": {"name": "元旦", "is_off": True},
        "2026-01-03": {"name": "元旦", "is_off": True},
        "2026-01-04": {"name": "元旦调休", "is_off": False},
        "2026-02-14": {"name": "春节调休", "is_off": False},
        "2026-02-15": {"name": "春节", "is_off": True},
        "2026-02-16": {"name": "春节", "is_off": True},
        "2026-02-17": {"name": "春节", "is_off": True},
        "2026-02-18": {"name": "春节", "is_off": True},
        "2026-02-19": {"name": "春节", "is_off": True},
        "2026-02-20": {"name": "春节", "is_off": True},
        "2026-02-21": {"name": "春节", "is_off": True},
        "2026-02-22": {"name": "春节", "is_off": True},
        "2026-02-23": {"name": "春节", "is_off": True},
        "2026-02-28": {"name": "春节调休", "is_off": False},
        "2026-04-04": {"name": "清明节", "is_off": True},
        "2026-04-05": {"name": "清明节", "is_off": True},
        "2026-04-06": {"name": "清明节", "is_off": True},
        "2026-05-01": {"name": "劳动节", "is_off": True},
        "2026-05-02": {"name": "劳动节", "is_off": True},
        "2026-05-03": {"name": "劳动节", "is_off": True},
        "2026-05-04": {"name": "劳动节", "is_off": True},
        "2026-05-05": {"name": "劳动节", "is_off": True},
        "2026-05-09": {"name": "劳动节调休", "is_off": False},
        "2026-06-19": {"name": "端午节", "is_off": True},
        "2026-06-20": {"name": "端午节", "is_off": True},
        "2026-06-21": {"name": "端午节", "is_off": True},
        "2026-09-20": {"name": "国庆调休", "is_off": False},
        "2026-09-25": {"name": "中秋节", "is_off": True},
        "2026-09-26": {"name": "中秋节", "is_off": True},
        "2026-09-27": {"name": "中秋节", "is_off": True},
        "2026-10-01": {"name": "国庆节", "is_off": True},
        "2026-10-02": {"name": "国庆节", "is_off": True},
        "2026-10-03": {"name": "国庆节", "is_off": True},
        "2026-10-04": {"name": "国庆节", "is_off": True},
        "2026-10-05": {"name": "国庆节", "is_off": True},
        "2026-10-06": {"name": "国庆节", "is_off": True},
        "2026-10-07": {"name": "国庆节", "is_off": True},
        "2026-10-10": {"name": "国庆调休", "is_off": False},
    },
    "2027": {
        "2027-01-01": {"name": "元旦", "is_off": True},
        "2027-01-02": {"name": "元旦", "is_off": True},
        "2027-01-03": {"name": "元旦", "is_off": True},
        "2027-01-31": {"name": "春节调休", "is_off": False},
        "2027-02-05": {"name": "春节", "is_off": True},
        "2027-02-06": {"name": "春节", "is_off": True},
        "2027-02-07": {"name": "春节", "is_off": True},
        "2027-02-08": {"name": "春节", "is_off": True},
        "2027-02-09": {"name": "春节", "is_off": True},
        "2027-02-10": {"name": "春节", "is_off": True},
        "2027-02-11": {"name": "春节", "is_off": True},
        "2027-02-12": {"name": "春节", "is_off": True},
        "2027-02-13": {"name": "春节", "is_off": True},
        "2027-02-14": {"name": "春节调休", "is_off": False},
        "2027-04-03": {"name": "清明节", "is_off": True},
        "2027-04-04": {"name": "清明节", "is_off": True},
        "2027-04-05": {"name": "清明节", "is_off": True},
        "2027-05-01": {"name": "劳动节", "is_off": True},
        "2027-05-02": {"name": "劳动节", "is_off": True},
        "2027-05-03": {"name": "劳动节", "is_off": True},
        "2027-05-04": {"name": "劳动节", "is_off": True},
        "2027-05-05": {"name": "劳动节", "is_off": True},
        "2027-05-08": {"name": "劳动节调休", "is_off": False},
        "2027-06-09": {"name": "端午节", "is_off": True},
        "2027-09-15": {"name": "中秋节", "is_off": True},
        "2027-09-26": {"name": "国庆调休", "is_off": False},
        "2027-10-01": {"name": "国庆节", "is_off": True},
        "2027-10-02": {"name": "国庆节", "is_off": True},
        "2027-10-03": {"name": "国庆节", "is_off": True},
        "2027-10-04": {"name": "国庆节", "is_off": True},
        "2027-10-05": {"name": "国庆节", "is_off": True},
        "2027-10-06": {"name": "国庆节", "is_off": True},
        "2027-10-07": {"name": "国庆节", "is_off": True},
        "2027-10-09": {"name": "国庆调休", "is_off": False},
    },
}


class HolidayService:
    def __init__(self) -> None:
        self._cache: Dict[str, Any] = {"years": {}}
        self._load_cache()

    def _load_cache(self) -> None:
        if HOLIDAY_CACHE_PATH.is_file():
            try:
                data = json.loads(HOLIDAY_CACHE_PATH.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("years"), dict):
                    self._cache = data
                    return
            except Exception:
                pass
        self._cache = {"years": {}}

    def _save_cache(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        HOLIDAY_CACHE_PATH.write_text(
            json.dumps(self._cache, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def _fetch_holiday_cn(self, year: int) -> Optional[Dict[str, Dict[str, Any]]]:
        url = f"https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as r:
            obj = json.loads(r.read().decode("utf-8"))
        days = obj.get("days")
        if not isinstance(days, list) or not days:
            return None
        out: Dict[str, Dict[str, Any]] = {}
        for item in days:
            ds = str(item.get("date") or "").strip()
            if not ds:
                continue
            out[ds] = {
                "name": str(item.get("name") or ""),
                "is_off": bool(item.get("isOffDay")),
            }
        return out

    def _fetch_timor(self, year: int) -> Optional[Dict[str, Dict[str, Any]]]:
        url = f"https://timor.tech/api/holiday/year/{year}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as r:
            obj = json.loads(r.read().decode("utf-8"))
        if obj.get("code") != 0 or not isinstance(obj.get("holiday"), dict):
            return None
        out: Dict[str, Dict[str, Any]] = {}
        for _, item in obj["holiday"].items():
            ds = str(item.get("date") or "").strip()
            if not ds:
                continue
            out[ds] = {
                "name": str(item.get("name") or ""),
                "is_off": bool(item.get("holiday")),
            }
        return out if out else None

    def ensure_years(self, years: Iterable[int], *, force_refresh: bool = False) -> Dict[str, Any]:
        changed = False
        summary: Dict[str, Any] = {}
        years_map = self._cache.setdefault("years", {})
        now_s = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        for y in sorted(set(int(x) for x in years)):
            yk = str(y)
            existing = years_map.get(yk)
            need_fetch = force_refresh or not existing
            # 如果之前仅是 fallback 或空数据，尝试补拉一次远程
            if existing and existing.get("source") == "builtin_fallback":
                need_fetch = True

            if need_fetch:
                fetched: Optional[Dict[str, Dict[str, Any]]] = None
                source = ""
                for src_name, fn in (("holiday-cn", self._fetch_holiday_cn), ("timor.tech", self._fetch_timor)):
                    try:
                        fetched = fn(y)
                        if fetched:
                            source = src_name
                            break
                    except Exception:
                        continue

                if fetched:
                    years_map[yk] = {
                        "source": source,
                        "updated": now_s,
                        "days": fetched,
                    }
                    changed = True
                elif not existing and yk in BUILTIN_FALLBACK:
                    years_map[yk] = {
                        "source": "builtin_fallback",
                        "updated": now_s,
                        "days": BUILTIN_FALLBACK[yk],
                    }
                    changed = True
                elif not existing:
                    years_map[yk] = {
                        "source": "unavailable",
                        "updated": now_s,
                        "days": {},
                    }
                    changed = True

            rec = years_map.get(yk) or {}
            summary[yk] = {
                "source": rec.get("source", "unknown"),
                "updated": rec.get("updated", ""),
                "count": len(rec.get("days") or {}),
            }

        if changed:
            self._save_cache()
        return summary

    def get_day_info(self, d: date) -> Dict[str, Any]:
        yk = str(d.year)
        ds = d.strftime("%Y-%m-%d")
        rec = (self._cache.get("years") or {}).get(yk) or {}
        days = rec.get("days") or {}
        item = days.get(ds)
        wd = d.weekday()  # 0=Mon .. 6=Sun
        if item is not None:
            is_off = bool(item.get("is_off"))
            return {
                "date": ds,
                "weekday": wd,
                "is_holiday": is_off,
                "is_makeup_workday": (not is_off) and wd >= 5,
                "is_legal_workday": not is_off,
                "holiday_name": str(item.get("name") or ""),
                "tag": "休" if is_off else ("班" if wd >= 5 else ""),
            }
        is_wknd = wd >= 5
        return {
            "date": ds,
            "weekday": wd,
            "is_holiday": False,
            "is_makeup_workday": False,
            "is_legal_workday": not is_wknd,
            "holiday_name": "",
            "tag": "",
        }


_HOLIDAY_SINGLETON: Optional[HolidayService] = None


def get_holiday_service() -> HolidayService:
    global _HOLIDAY_SINGLETON
    if _HOLIDAY_SINGLETON is None:
        _HOLIDAY_SINGLETON = HolidayService()
    return _HOLIDAY_SINGLETON
