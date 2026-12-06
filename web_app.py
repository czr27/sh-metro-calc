# -*- coding: utf-8 -*-
"""
上海地铁次卡与通勤最优方案计算器 — PC & 手机代理访问网页服务
默认端口：61591，监听 0.0.0.0（兼容局域网与手机代理访问）。
"""

from __future__ import annotations

import json
import os
import socket
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List

from flask import Flask, Response, jsonify, request

from holiday_service import get_holiday_service
from metro_data import get_metro_graph
from optimizer import (
    DEFAULT_POLICY,
    project_profile_progress,
    solve_all_strategies,
)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
PROFILES_PATH = DATA_DIR / "profiles.json"
LIKES_PATH = DATA_DIR / "likes.json"
UI_HTML_PATH = BASE_DIR / "web_ui.html"

PORT = int(os.environ.get("SH_METRO_CALC_PORT", "61591"))

app = Flask(__name__)


def _load_profiles() -> Dict[str, Any]:
    if PROFILES_PATH.is_file():
        try:
            obj = json.loads(PROFILES_PATH.read_text(encoding="utf-8"))
            if isinstance(obj, dict) and isinstance(obj.get("profiles"), dict):
                return obj
        except Exception:
            pass
    return {"last_profile_id": "", "profiles": {}}


def _save_profiles(store: Dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PROFILES_PATH.write_text(
        json.dumps(store, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _compact_adopted_plan(plan: Any) -> Dict[str, Any]:
    """压缩已采纳方案，只保留进度推算所需字段，避免 profiles.json 过大。"""
    if not isinstance(plan, dict):
        return {}
    cal = []
    for cd in plan.get("calendar") or []:
        cal.append(
            {
                "date": cd.get("date"),
                "month": cd.get("month"),
                "metro_cash": cd.get("metro_cash", 0.0),
                "active_pass_id": cd.get("active_pass_id"),
                "pass_remaining_after": cd.get("pass_remaining_after"),
            }
        )
    return {
        "strategy_id": plan.get("id") or plan.get("strategy_id") or "optimal_mix",
        "strategy_name": plan.get("name") or plan.get("strategy_name") or "",
        "saved_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "passes_schedule": plan.get("passes_schedule") or [],
        "calendar": cal,
    }


@app.route("/")
def index() -> Response:
    if not UI_HTML_PATH.is_file():
        return Response("<h3>缺少 web_ui.html</h3>", status=500, mimetype="text/html; charset=utf-8")
    html = UI_HTML_PATH.read_text(encoding="utf-8")
    resp = Response(html, mimetype="text/html; charset=utf-8")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/meta", methods=["GET"])
def api_meta():
    g = get_metro_graph()
    hs = get_holiday_service()
    today = date.today()
    hmeta = hs.ensure_years([today.year, today.year + 1])
    store = _load_profiles()
    return jsonify(
        {
            "ok": True,
            "today": today.strftime("%Y-%m-%d"),
            "policy": DEFAULT_POLICY,
            "metro_stats": {
                "loaded": g.loaded,
                "station_count": len(g.stations),
                "line_count": len(g.lines),
            },
            "holiday_meta": hmeta,
            "last_profile_id": store.get("last_profile_id") or "",
        }
    )


@app.route("/api/stations", methods=["GET"])
def api_stations():
    q = request.args.get("q", "")
    limit = min(80, max(5, int(request.args.get("limit", "30"))))
    g = get_metro_graph()
    return jsonify({"ok": True, "stations": g.list_stations(q, limit=limit)})


@app.route("/api/fare", methods=["GET"])
def api_fare():
    origin = request.args.get("origin", "")
    dest = request.args.get("dest", "")
    g = get_metro_graph()
    return jsonify(g.estimate_fare(origin, dest))


@app.route("/api/metro/refresh", methods=["POST"])
def api_metro_refresh():
    g = get_metro_graph()
    try:
        g.refresh_from_remote()
        return jsonify(
            {
                "ok": True,
                "station_count": len(g.stations),
                "line_count": len(g.lines),
            }
        )
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


@app.route("/api/holidays/refresh", methods=["POST"])
def api_holidays_refresh():
    body = request.get_json(silent=True) or {}
    today = date.today()
    years = body.get("years") or [today.year, today.year + 1]
    hs = get_holiday_service()
    meta = hs.ensure_years(years, force_refresh=True)
    return jsonify({"ok": True, "holiday_meta": meta})


@app.route("/api/calculate", methods=["POST"])
def api_calculate():
    cfg = request.get_json(silent=True) or {}
    try:
        # 若用户选了起止站但未直接传 base_fare，自动计算票价
        if cfg.get("fare_mode") == "station" and cfg.get("origin_station") and cfg.get("dest_station"):
            if not cfg.get("base_fare_override"):
                fare_res = get_metro_graph().estimate_fare(
                    str(cfg["origin_station"]), str(cfg["dest_station"])
                )
                if fare_res.get("ok"):
                    cfg["base_fare"] = fare_res["fare"]
        adopted_plan = cfg.pop("adopted_plan", None)
        res = solve_all_strategies(cfg, adopted_plan=adopted_plan if isinstance(adopted_plan, dict) else None)
        return jsonify(res)
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


@app.route("/api/profiles", methods=["GET"])
def api_list_profiles():
    store = _load_profiles()
    items: List[Dict[str, Any]] = []
    for pid, p in (store.get("profiles") or {}).items():
        cfg = p.get("config") or {}
        adopted = p.get("adopted_plan") or {}
        items.append(
            {
                "id": pid,
                "name": p.get("name") or "未命名档案",
                "updated_at": p.get("updated_at") or "",
                "base_fare": cfg.get("base_fare"),
                "origin_station": cfg.get("origin_station") or "",
                "dest_station": cfg.get("dest_station") or "",
                "has_adopted_plan": bool(adopted.get("passes_schedule") or adopted.get("calendar")),
                "adopted_strategy_name": adopted.get("strategy_name") or "",
            }
        )
    items.sort(key=lambda x: x["updated_at"], reverse=True)
    return jsonify(
        {
            "ok": True,
            "last_profile_id": store.get("last_profile_id") or "",
            "profiles": items,
        }
    )


@app.route("/api/profiles/<pid>", methods=["GET"])
def api_get_profile(pid: str):
    store = _load_profiles()
    p = (store.get("profiles") or {}).get(pid)
    if not p:
        return jsonify({"ok": False, "error": "档案不存在"}), 404
    store["last_profile_id"] = pid
    _save_profiles(store)
    proj = project_profile_progress(p)
    return jsonify(
        {
            "ok": True,
            "profile": {
                "id": pid,
                "name": p.get("name") or "未命名档案",
                "updated_at": p.get("updated_at") or "",
                "config": p.get("config") or {},
                "adopted_plan": p.get("adopted_plan") or None,
                "has_adopted_plan": bool((p.get("adopted_plan") or {}).get("calendar")),
                "adopted_strategy_name": (p.get("adopted_plan") or {}).get("strategy_name") or "",
            },
            "projection": proj,
        }
    )


@app.route("/api/profiles", methods=["POST"])
def api_save_profile():
    body = request.get_json(silent=True) or {}
    store = _load_profiles()
    pid = str(body.get("id") or "").strip() or uuid.uuid4().hex[:10]
    name = str(body.get("name") or "").strip() or f"通勤方案 {datetime.now().strftime('%m-%d %H:%M')}"
    cfg = body.get("config")
    if not isinstance(cfg, dict):
        return jsonify({"ok": False, "error": "缺少 config"}), 400

    existing = (store.get("profiles") or {}).get(pid) or {}
    adopted_raw = body.get("adopted_plan")
    if adopted_raw is not None:
        adopted = _compact_adopted_plan(adopted_raw)
    else:
        adopted = existing.get("adopted_plan") or {}

    record = {
        "id": pid,
        "name": name,
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "config": cfg,
        "adopted_plan": adopted,
    }
    store.setdefault("profiles", {})[pid] = record
    store["last_profile_id"] = pid
    _save_profiles(store)

    return jsonify(
        {
            "ok": True,
            "id": pid,
            "name": name,
            "updated_at": record["updated_at"],
            "has_adopted_plan": bool(adopted.get("calendar")),
        }
    )


@app.route("/api/profiles/<pid>", methods=["DELETE"])
def api_delete_profile(pid: str):
    store = _load_profiles()
    profs = store.get("profiles") or {}
    if pid in profs:
        del profs[pid]
        if store.get("last_profile_id") == pid:
            store["last_profile_id"] = next(iter(profs.keys()), "")
        _save_profiles(store)
        return jsonify({"ok": True})
    return jsonify({"ok": False, "error": "档案不存在"}), 404


@app.route("/api/likes", methods=["GET"])
def api_get_likes():
    total = 0
    if LIKES_PATH.is_file():
        try:
            total = int((json.loads(LIKES_PATH.read_text(encoding="utf-8")) or {}).get("total_hearts", 0))
        except Exception:
            total = 0
    return jsonify({"ok": True, "total_hearts": total})


@app.route("/api/likes", methods=["POST"])
def api_add_like():
    total = 0
    if LIKES_PATH.is_file():
        try:
            total = int((json.loads(LIKES_PATH.read_text(encoding="utf-8")) or {}).get("total_hearts", 0))
        except Exception:
            total = 0
    total += 1
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    LIKES_PATH.write_text(json.dumps({"total_hearts": total}, ensure_ascii=False), encoding="utf-8")
    return jsonify({"ok": True, "total_hearts": total})


def _get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


if __name__ == "__main__":
    # 启动前预热地铁图与今明两年节假日缓存
    g = get_metro_graph()
    today = date.today()
    hmeta = get_holiday_service().ensure_years([today.year, today.year + 1])
    lan_ip = _get_lan_ip()
    print("=" * 60)
    print(f"上海地铁次卡最优规划器已启动")
    print(f"  本机访问: http://127.0.0.1:{PORT}/")
    print(f"  局域网/手机代理: http://{lan_ip}:{PORT}/")
    print(f"  已加载地铁站: {len(g.stations)} 个 ({len(g.lines)} 条线路)")
    print(f"  已缓存节假日: {hmeta}")
    print("=" * 60)
    app.run(host="0.0.0.0", port=PORT, debug=False, threaded=True)
