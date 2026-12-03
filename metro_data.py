# -*- coding: utf-8 -*-
"""
上海地铁站点拓扑、里程与 2026-12-01 新票价计算引擎。
数据源：高德公开地铁拓扑 JSON（本地缓存 data/shanghai_metro_raw.json，支持离线使用与按需更新）。
"""

from __future__ import annotations

import heapq
import json
import math
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DATA_DIR = Path(__file__).resolve().parent / "data"
RAW_METRO_PATH = DATA_DIR / "shanghai_metro_raw.json"
OFFICIAL_DIST_PATH = DATA_DIR / "official_edge_distances.json"
AMAP_SUBWAY_URL = "https://map.amap.com/service/subway?srhdata=3100_drw_shanghai.json"

# 仅用于极少数未匹配官方站间距的兜底边（全网489条官方边实测中位数 1.0163）
TRACK_CURVATURE_FACTOR = 1.02

# 不支持地铁计次票的特殊线路关键字
NON_PASS_LINE_KEYWORDS = ("磁浮", "市域", "金山")


def haversine_km(lng1: float, lat1: float, lng2: float, lat2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def calc_metro_fare_2026(km: float) -> int:
    """
    2026年12月1日起实施的上海轨道交通（市区常规线路）票价阶梯：
      0-4km: 3元
      4-8km: 4元
      8-12km: 5元
      12-16km: 6元
      16-23km: 7元
      23-30km: 8元
      30-40km: 9元
      40-50km: 10元
      50km以上: 每15km加收1元
    """
    if km <= 4.0:
        return 3
    if km <= 8.0:
        return 4
    if km <= 12.0:
        return 5
    if km <= 16.0:
        return 6
    if km <= 23.0:
        return 7
    if km <= 30.0:
        return 8
    if km <= 40.0:
        return 9
    if km <= 50.0:
        return 10
    return min(15, 10 + int(math.ceil((km - 50.0) / 15.0)))


class ShanghaiMetroGraph:
    def __init__(self) -> None:
        self.stations: Dict[str, Dict[str, Any]] = {}
        self.lines: List[Dict[str, Any]] = []
        # adj[station_name] = list of (neighbor_name, dist_km, line_name, is_special)
        self.adj: Dict[str, List[Tuple[str, float, str, bool]]] = {}
        self.loaded = False
        self.load()

    def refresh_from_remote(self) -> bool:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(
            AMAP_SUBWAY_URL,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
        json.loads(raw)  # validate JSON
        RAW_METRO_PATH.write_text(raw, encoding="utf-8")
        self.load()
        return True

    def load(self) -> None:
        if not RAW_METRO_PATH.is_file():
            try:
                self.refresh_from_remote()
                return
            except Exception:
                self.loaded = False
                return

        raw = json.loads(RAW_METRO_PATH.read_text(encoding="utf-8"))
        official_dists: Dict[str, float] = {}
        if OFFICIAL_DIST_PATH.is_file():
            try:
                official_dists = json.loads(OFFICIAL_DIST_PATH.read_text(encoding="utf-8"))
            except Exception:
                official_dists = {}
        self.stations.clear()
        self.lines.clear()
        self.adj.clear()

        seen_lines: Dict[str, Dict[str, Any]] = {}

        for line in raw.get("l") or []:
            kn = str(line.get("kn") or "")
            ln = str(line.get("ln") or kn).strip()
            color = "#" + str(line.get("cl") or "3B82F6").lstrip("#")
            is_loop = str(line.get("lo") or "0") == "1"
            is_special = any(k in kn or k in ln for k in NON_PASS_LINE_KEYWORDS)

            active_sts: List[Tuple[str, float, float, str]] = []
            for st in line.get("st") or []:
                # su == "1" 为正常运营站点
                if str(st.get("su") or "1") != "1":
                    continue
                name = str(st.get("n") or "").strip()
                sl = str(st.get("sl") or "")
                if not name or "," not in sl:
                    continue
                try:
                    lng_s, lat_s = sl.split(",", 1)
                    lng, lat = float(lng_s), float(lat_s)
                except Exception:
                    continue
                sp = str(st.get("sp") or "").strip()
                active_sts.append((name, lng, lat, sp))

                if name not in self.stations:
                    self.stations[name] = {
                        "name": name,
                        "pinyin": sp,
                        "pinyin_compact": sp.replace(" ", "").lower(),
                        "lng": lng,
                        "lat": lat,
                        "lines": [],
                        "only_special": is_special,
                    }
                info = self.stations[name]
                if ln not in info["lines"]:
                    info["lines"].append(ln)
                if not is_special:
                    info["only_special"] = False

            if ln not in seen_lines:
                seen_lines[ln] = {
                    "name": ln,
                    "full_name": kn,
                    "color": color,
                    "is_special": is_special,
                    "stations": [],
                }
            for nm, *_ in active_sts:
                if nm not in seen_lines[ln]["stations"]:
                    seen_lines[ln]["stations"].append(nm)

            def _add_edge(a: Tuple[str, float, float, str], b: Tuple[str, float, float, str]) -> None:
                n1, lng1, lat1, _ = a
                n2, lng2, lat2, _ = b
                if n1 == n2:
                    return
                ek = "|".join(sorted([n1, n2]))
                if ek in official_dists:
                    dist = float(official_dists[ek])
                else:
                    dist = haversine_km(lng1, lat1, lng2, lat2) * TRACK_CURVATURE_FACTOR
                    dist = max(0.45, dist)
                self.adj.setdefault(n1, []).append((n2, dist, ln, is_special))
                self.adj.setdefault(n2, []).append((n1, dist, ln, is_special))

            for i in range(len(active_sts) - 1):
                _add_edge(active_sts[i], active_sts[i + 1])
            if is_loop and len(active_sts) >= 3:
                _add_edge(active_sts[-1], active_sts[0])

        self.lines = list(seen_lines.values())
        self.loaded = bool(self.stations)

    def list_stations(self, query: str = "", limit: int = 40) -> List[Dict[str, Any]]:
        q = (query or "").strip().lower()
        q_nospace = q.replace(" ", "")
        out: List[Tuple[int, Dict[str, Any]]] = []
        for st in self.stations.values():
            name = st["name"]
            py = st["pinyin_compact"]
            if not q:
                score = 1
            elif name.lower() == q:
                score = 0
            elif name.lower().startswith(q):
                score = 1
            elif q in name.lower():
                score = 2
            elif py.startswith(q_nospace):
                score = 3
            elif q_nospace in py:
                score = 4
            elif any(q in ln.lower() for ln in st["lines"]):
                score = 5
            else:
                continue
            out.append(
                (
                    score,
                    {
                        "name": name,
                        "lines": st["lines"],
                        "pinyin": st["pinyin"],
                        "only_special": st["only_special"],
                    },
                )
            )
        out.sort(key=lambda x: (x[0], len(x[1]["name"]), x[1]["name"]))
        return [item for _, item in out[:limit]]

    def estimate_fare(self, origin: str, dest: str) -> Dict[str, Any]:
        origin = (origin or "").strip()
        dest = (dest or "").strip()
        if not origin or not dest:
            return {"ok": False, "error": "请输入起点和终点站名"}
        if origin not in self.stations:
            return {"ok": False, "error": f"未找到起点站：{origin}"}
        if dest not in self.stations:
            return {"ok": False, "error": f"未找到终点站：{dest}"}
        if origin == dest:
            return {
                "ok": True,
                "origin": origin,
                "dest": dest,
                "distance_km": 0.0,
                "stops": 0,
                "fare": 3,
                "pass_eligible": not self.stations[origin]["only_special"],
                "lines_used": self.stations[origin]["lines"][:1],
                "transfers": [],
                "note": "同站进出按起步价 3 元计算",
            }

        # 优先仅走常规地铁线路（符合计次票覆盖范围），若不可达再放开特殊线路
        res = self._dijkstra(origin, dest, allow_special=False)
        used_special = False
        if res is None:
            res = self._dijkstra(origin, dest, allow_special=True)
            used_special = True
        if res is None:
            return {"ok": False, "error": f"未能找到 {origin} 到 {dest} 的连通路径"}

        dist_km, path_nodes, path_lines = res
        fare = calc_metro_fare_2026(dist_km)
        # 统计经过线路与换乘站
        lines_used: List[str] = []
        transfers: List[str] = []
        prev_ln = ""
        for idx, ln in enumerate(path_lines):
            if ln and ln != prev_ln:
                lines_used.append(ln)
                if prev_ln:
                    transfers.append(path_nodes[idx])
                prev_ln = ln

        note = "按 2026-12-01 上海地铁新票价里程阶梯估算（若与实际有 ±1 元误差可直接微调单程票价）"
        if used_special:
            note = "路径包含市域线/磁浮线，计次票不适用该段，建议手动确认实际票价"

        return {
            "ok": True,
            "origin": origin,
            "dest": dest,
            "distance_km": round(dist_km, 2),
            "stops": max(0, len(path_nodes) - 1),
            "fare": fare,
            "pass_eligible": not used_special,
            "lines_used": lines_used,
            "transfers": transfers,
            "note": note,
        }

    def _dijkstra(
        self, origin: str, dest: str, *, allow_special: bool
    ) -> Optional[Tuple[float, List[str], List[str]]]:
        # State: (dist, transfers_tiebreak, station, last_line)
        pq: List[Tuple[float, int, str, str]] = [(0.0, 0, origin, "")]
        best: Dict[Tuple[str, str], Tuple[float, int]] = {(origin, ""): (0.0, 0)}
        parent: Dict[Tuple[str, str], Tuple[str, str]] = {}

        target_key: Optional[Tuple[str, str]] = None
        while pq:
            d, tr, u, last_ln = heapq.heappop(pq)
            if (d, tr) > best.get((u, last_ln), (1e18, 10**9)):
                continue
            if u == dest:
                target_key = (u, last_ln)
                break
            for v, w, ln, is_sp in self.adj.get(u, []):
                if is_sp and not allow_special:
                    continue
                nd = d + w
                ntr = tr + (1 if (last_ln and ln != last_ln) else 0)
                key = (v, ln)
                cur = best.get(key)
                # 最短里程优先（与上海地铁最短路径计价一致），同里程时换乘更少优先
                if cur is None or (nd < cur[0] - 1e-6) or (abs(nd - cur[0]) <= 1e-6 and ntr < cur[1]):
                    best[key] = (nd, ntr)
                    parent[key] = (u, last_ln)
                    heapq.heappush(pq, (nd, ntr, v, ln))

        if target_key is None:
            return None

        total_dist = best[target_key][0]
        nodes: List[str] = []
        edge_lines: List[str] = []
        cur_k = target_key
        while cur_k[0] != origin:
            nodes.append(cur_k[0])
            edge_lines.append(cur_k[1])
            cur_k = parent[cur_k]
        nodes.append(origin)
        nodes.reverse()
        edge_lines.reverse()
        return total_dist, nodes, edge_lines


_GRAPH_SINGLETON: Optional[ShanghaiMetroGraph] = None


def get_metro_graph() -> ShanghaiMetroGraph:
    global _GRAPH_SINGLETON
    if _GRAPH_SINGLETON is None:
        _GRAPH_SINGLETON = ShanghaiMetroGraph()
    return _GRAPH_SINGLETON
