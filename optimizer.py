# -*- coding: utf-8 -*-
"""
上海地铁 2026-12-01 新政（计次票 + 自然月满90元9折 + 公交换乘1元）
近一年动态规划最优购买/激活与每日出行方式决策引擎。
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from holiday_service import get_holiday_service

DEFAULT_PASS_TIERS: List[Dict[str, Any]] = [
    {"id": "p35", "name": "35次卡", "rides": 35, "price": 190.0},
    {"id": "p45", "name": "45次卡", "rides": 45, "price": 210.0},
    {"id": "p60", "name": "60次卡", "rides": 60, "price": 270.0},
    {"id": "p90", "name": "90次卡", "rides": 90, "price": 390.0},
]

DEFAULT_POLICY: Dict[str, Any] = {
    "valid_days": 31,             # 激活当日及之后30个自然日 = 31天
    "buy_before_max_days": 7,     # 购买日起7个自然日内须激活
    "monthly_threshold": 90.0,    # 自然月累计满90元
    "monthly_discount": 0.9,      # 满额后后续行程9折
    "bus_transfer_discount": 1.0, # 公交与地铁120分钟内换乘立减1元
    "pass_tiers": DEFAULT_PASS_TIERS,
}


def _parse_date(s: Any, default: Optional[date] = None) -> Optional[date]:
    if not s:
        return default
    if isinstance(s, date):
        return s
    txt = str(s).strip()
    if not txt:
        return default
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y%m%d"):
        try:
            return datetime.strptime(txt, fmt).date()
        except ValueError:
            continue
    return default


def _fmt_date(d: date) -> str:
    return d.strftime("%Y-%m-%d")


@dataclass
class Trip:
    day_idx: int
    date_str: str
    month_key: str
    fare: float
    bus_before: int
    bus_after: int
    bus_fare: float
    source: str  # "commute" | "recurring" | "one_off"
    label: str = ""
    bus_before_transfer: bool = True
    bus_after_transfer: bool = True
    bus_before_legs: Optional[List[Dict[str, Any]]] = None
    bus_after_legs: Optional[List[Dict[str, Any]]] = None
    transfer_from_prev_bus: bool = False
    rule_id: str = ""
    method_override: Optional[str] = None  # None (auto) | "pass" | "card"


def _trip_costs(
    tr: Trip,
    m_curr: float,
    threshold: float,
    discount: float,
    transfer_disc: float,
) -> Dict[str, float]:
    """
    计算单趟行程在「交通卡」vs「次卡」下的现金支出、换乘优惠和累计推进。
    支持分别控制地铁前/后公交是否与地铁构成 120 分钟内短时换乘（耦合 vs 去耦），
    以及异构逐段公交链（bus_before_legs / bus_after_legs / transfer_from_prev_bus）。
    """
    mf = max(0.0, float(tr.fare))
    td = max(0.0, float(transfer_disc))

    if tr.bus_before_legs is not None or tr.bus_after_legs is not None or tr.transfer_from_prev_bus:
        b_legs = tr.bus_before_legs or []
        a_legs = tr.bus_after_legs or []

        # 1) 公交（地铁前）：段间公交换乘在交通卡与次卡模式下均生效
        bus_before_paid = 0.0
        bus_before_saved = 0.0
        for i, leg in enumerate(b_legs):
            f = max(0.0, float(leg.get("fare", 0.0)))
            if i > 0 and leg.get("transfer"):
                bus_before_paid += max(0.0, f - td)
                bus_before_saved += min(td, f)
            else:
                bus_before_paid += f

        # 2) 地铁段（仅刷交通卡时可享上段公交 120 分钟换乘优惠）
        metro_base_card = mf
        transfer_saved_card = bus_before_saved
        has_prev_bus_tr = bool(tr.transfer_from_prev_bus) or (len(b_legs) > 0 and bool(getattr(tr, "bus_before_transfer", True)))
        if has_prev_bus_tr:
            metro_base_card = max(0.0, mf - td)
            transfer_saved_card += min(td, mf)

        if m_curr >= threshold - 1e-6:
            metro_paid_card = round(metro_base_card * discount, 2)
            month_disc_saved = round(metro_base_card - metro_paid_card, 2)
        else:
            metro_paid_card = round(metro_base_card, 2)
            month_disc_saved = 0.0
        m_next_card = round(min(threshold, m_curr + metro_paid_card), 2)

        # 3) 公交（地铁后）：首段公交仅在地铁刷交通卡时可享公铁换乘优惠；若地铁刷次卡则首段公交无换乘优惠
        bus_after_card = 0.0
        bus_after_pass = 0.0
        bus_after_pass_saved = 0.0
        for i, leg in enumerate(a_legs):
            f = max(0.0, float(leg.get("fare", 0.0)))
            wants_tr = bool(leg.get("transfer"))
            if wants_tr:
                bus_after_card += max(0.0, f - td)
                transfer_saved_card += min(td, f)
            else:
                bus_after_card += f
            if i > 0 and wants_tr:
                bus_after_pass += max(0.0, f - td)
                bus_after_pass_saved += min(td, f)
            else:
                bus_after_pass += f

        bus_paid_card = round(bus_before_paid + bus_after_card, 2)
        total_card = round(metro_paid_card + bus_paid_card, 2)
        bus_paid_pass = round(bus_before_paid + bus_after_pass, 2)
        pass_saved = round(bus_before_saved + bus_after_pass_saved, 2)
        return {
            "card_total": total_card,
            "card_metro": metro_paid_card,
            "card_bus": bus_paid_card,
            "card_m_next": m_next_card,
            "card_transfer_saved": round(transfer_saved_card, 2),
            "card_month_disc_saved": month_disc_saved,
            "pass_cash": bus_paid_pass,
            "pass_bus": bus_paid_pass,
            "pass_transfer_saved": pass_saved,
            "saving_if_pass": round(total_card - bus_paid_pass, 2),
            "metro_base_card": metro_base_card,
        }

    bb = max(0, int(tr.bus_before))
    ba = max(0, int(tr.bus_after))
    bf = max(0.0, float(tr.bus_fare))
    bb_tr = bool(getattr(tr, "bus_before_transfer", True))
    ba_tr = bool(getattr(tr, "bus_after_transfer", True))

    # --- 1) 交通卡模式 ---
    if bb >= 1 and bb_tr:
        bus_before_card = bf + (bb - 1) * max(0.0, bf - td)
        metro_base_card = max(0.0, mf - td)
        transfer_saved_card = min(td, mf) + (bb - 1) * min(td, bf)
    else:
        bus_before_card = bb * bf
        metro_base_card = mf
        transfer_saved_card = 0.0

    if m_curr >= threshold - 1e-6:
        metro_paid_card = round(metro_base_card * discount, 2)
        month_disc_saved = round(metro_base_card - metro_paid_card, 2)
    else:
        metro_paid_card = round(metro_base_card, 2)
        month_disc_saved = 0.0

    m_next_card = round(min(threshold, m_curr + metro_paid_card), 2)

    if ba >= 1 and ba_tr:
        bus_after_card = ba * max(0.0, bf - td)
        transfer_saved_card += ba * min(td, bf)
    else:
        bus_after_card = ba * bf

    bus_paid_card = round(bus_before_card + bus_after_card, 2)
    total_card = round(metro_paid_card + bus_paid_card, 2)

    # --- 2) 次卡模式（不享公铁换乘优惠，不计入月度累计） ---
    if bb >= 1 and bb_tr:
        bus_before_pass = bf + (bb - 1) * max(0.0, bf - td)
        bus_only_transfer = (bb - 1) * min(td, bf)
    else:
        bus_before_pass = bb * bf
        bus_only_transfer = 0.0

    if ba >= 1 and ba_tr:
        # 地铁换第一趟公交无优惠；若后续还有公交间换乘仍可享公交间换乘优惠
        bus_after_pass = bf + (ba - 1) * max(0.0, bf - td)
        bus_only_transfer += (ba - 1) * min(td, bf)
    else:
        bus_after_pass = ba * bf

    bus_paid_pass = round(bus_before_pass + bus_after_pass, 2)
    total_pass_cash = bus_paid_pass

    return {
        "card_total": total_card,
        "card_metro": metro_paid_card,
        "card_bus": bus_paid_card,
        "card_m_next": m_next_card,
        "card_transfer_saved": round(transfer_saved_card, 2),
        "card_month_disc_saved": month_disc_saved,
        "pass_cash": total_pass_cash,
        "pass_bus": bus_paid_pass,
        "pass_transfer_saved": round(bus_only_transfer, 2),
        "saving_if_pass": round(total_card - total_pass_cash, 2),
        "metro_base_card": metro_base_card,
    }


def _compile_chain_legs(
    legs: List[Dict[str, Any]],
    day_idx: int,
    ds: str,
    mk: str,
    default_label: str,
    transfer_disc: float,
) -> Tuple[List[Trip], int, float]:
    """将用户按顺序拼装的行程链 [{ kind:'metro'|'bus', fare, transfer_from_prev, label }] 编译为精确可优化的行程。"""
    out_trips: List[Trip] = []
    standalone_bus_legs = 0
    standalone_bus_cost = 0.0
    td = max(0.0, float(transfer_disc if transfer_disc is not None else 1.0))

    pending_buses: List[Dict[str, Any]] = []
    prev_kind = ""

    for leg in legs:
        if not isinstance(leg, dict):
            continue
        fare = max(0.0, float(leg.get("fare") or 0.0))
        tr_prev = bool(leg.get("transfer_from_prev"))
        kind = str(leg.get("kind") or "")
        if kind == "bus":
            if out_trips and (prev_kind == "metro" or (prev_kind == "bus" and not pending_buses)):
                last_trip = out_trips[-1]
                if last_trip.bus_after_legs is None:
                    last_trip.bus_after_legs = []
                last_trip.bus_after_legs.append({"fare": fare, "transfer": tr_prev})
                last_trip.bus_after = len(last_trip.bus_after_legs)
            else:
                pending_buses.append({"fare": fare, "transfer": tr_prev})
            prev_kind = "bus"
        elif kind == "metro":
            b_legs = list(pending_buses)
            pending_buses = []
            transfer_from_prev_bus = prev_kind == "bus" and tr_prev
            trip = Trip(
                day_idx=day_idx,
                date_str=ds,
                month_key=mk,
                fare=fare,
                bus_before=len(b_legs),
                bus_after=0,
                bus_fare=b_legs[0]["fare"] if b_legs else 0.0,
                source="one_off",
                label=str(leg.get("label") or default_label or "临时行程"),
                bus_before_transfer=transfer_from_prev_bus,
                bus_after_transfer=False,
                bus_before_legs=b_legs,
                bus_after_legs=[],
                transfer_from_prev_bus=transfer_from_prev_bus,
            )
            out_trips.append(trip)
            prev_kind = "metro"

    if pending_buses:
        for i, pb in enumerate(pending_buses):
            f = pb["fare"]
            standalone_bus_legs += 1
            standalone_bus_cost += max(0.0, f - td) if (i > 0 and pb.get("transfer")) else f
        standalone_bus_cost = round(standalone_bus_cost, 2)

    return out_trips, standalone_bus_legs, standalone_bus_cost


def _make_commute_bus_legs(
    trip_idx: int,
    cfg: Dict[str, Any],
) -> Tuple[int, int, float, bool, bool]:
    if not cfg.get("bus_enabled"):
        return 0, 0, 0.0, False, False
    bf = max(0.0, float(cfg.get("bus_fare", 2.0)))
    mode = str(cfg.get("bus_mode") or "simple")
    if mode == "detailed":
        if trip_idx % 2 == 0:
            return (
                max(0, int(cfg.get("outbound_bus_before", 1))),
                max(0, int(cfg.get("outbound_bus_after", 0))),
                bf,
                bool(cfg.get("outbound_bus_before_transfer", True)),
                bool(cfg.get("outbound_bus_after_transfer", True)),
            )
        return (
            max(0, int(cfg.get("return_bus_before", 0))),
            max(0, int(cfg.get("return_bus_after", 1))),
            bf,
            bool(cfg.get("return_bus_before_transfer", True)),
            bool(cfg.get("return_bus_after_transfer", True)),
        )
    # simple symmetric mode
    k = max(0, int(cfg.get("bus_count_per_metro", 1)))
    coupled = bool(cfg.get("bus_transfer_coupled", True))
    if k == 0:
        return 0, 0, bf, False, False
    if trip_idx % 2 == 0:
        return 1, k - 1, bf, coupled, coupled
    return k - 1, 1, bf, coupled, coupled


def build_timeline(
    cfg: Dict[str, Any],
    start_date: date,
    horizon_days: int,
    override_cutoff_date: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    生成 [start_date, start_date + horizon_days - 1] 每一天的节假日信息与全部地铁行程。
    """
    hs = get_holiday_service()
    end_date = start_date + timedelta(days=horizon_days - 1)
    years_needed = list(range(start_date.year, end_date.year + 1))
    holiday_meta = hs.ensure_years(years_needed)

    base_fare = max(0.0, float(cfg.get("base_fare", 6.0)))
    commute_mode = str(cfg.get("commute_mode") or "legal_workday")
    commute_trips = max(0, int(cfg.get("commute_trips_per_day", 2)))
    follow_holidays = bool(cfg.get("follow_holidays", True))
    include_makeup = bool(cfg.get("include_makeup_workdays", True))
    custom_weekdays = set(int(x) for x in (cfg.get("custom_weekdays") or [0, 1, 2, 3, 4]))
    cycle_interval = max(1, int(cfg.get("commute_cycle_days", 2)))
    cycle_anchor = _parse_date(cfg.get("commute_cycle_anchor"), start_date) or start_date

    recurring_rules = [r for r in (cfg.get("recurring_rules") or []) if r.get("enabled", True)]
    one_off_by_date: Dict[str, List[Dict[str, Any]]] = {}
    for ev in cfg.get("one_off_events") or []:
        ds = str(ev.get("date") or "").strip()
        if ds:
            one_off_by_date.setdefault(ds, []).append(ev)

    raw_overrides = cfg.get("trip_method_overrides")
    overrides_by_date: Dict[str, Any] = raw_overrides if isinstance(raw_overrides, dict) else {}

    days: List[Dict[str, Any]] = []
    for idx in range(horizon_days):
        d = start_date + timedelta(days=idx)
        ds = _fmt_date(d)
        mk = d.strftime("%Y-%m")
        hinfo = hs.get_day_info(d)

        # 1) 判断常规通勤是否触发
        is_commute_day = False
        if commute_trips > 0:
            if commute_mode == "legal_workday":
                is_commute_day = bool(hinfo["is_legal_workday"])
            elif commute_mode == "custom_weekdays":
                if hinfo["is_holiday"] and follow_holidays:
                    is_commute_day = False
                elif hinfo["is_makeup_workday"] and follow_holidays and include_makeup:
                    is_commute_day = True
                else:
                    is_commute_day = d.weekday() in custom_weekdays
            elif commute_mode == "every_n_days":
                delta = (d - cycle_anchor).days
                if delta >= 0 and delta % cycle_interval == 0:
                    if not (follow_holidays and hinfo["is_holiday"]):
                        is_commute_day = True

        evs = one_off_by_date.get(ds) or []
        skip_commute = any(e.get("action") == "skip_commute" for e in evs)
        replace_evs = [e for e in evs if e.get("action") == "replace_day"]
        add_evs = [e for e in evs if e.get("action") == "add_trips"]
        chain_evs = [e for e in evs if e.get("action") == "add_chain"]
        extra_standalone_bus_legs = 0
        extra_standalone_bus_cost = 0.0
        transfer_disc = float(cfg.get("transfer_discount", (cfg.get("policy") or {}).get("bus_transfer_discount", 1.0)))

        trips: List[Trip] = []
        day_notes: List[str] = []

        if replace_evs:
            for e in replace_evs:
                cnt = max(0, int(e.get("trips", 0)))
                efare = max(0.0, float(e.get("fare", base_fare)))
                ebf = max(0.0, float(e.get("bus_fare", cfg.get("bus_fare", 2.0))))
                ebb = max(0, int(e.get("bus_before", 0)))
                eba = max(0, int(e.get("bus_after", 0)))
                e_coupled = bool(e.get("bus_transfer_coupled", cfg.get("bus_transfer_coupled", True)))
                lbl = str(e.get("label") or "自定义当日")
                day_notes.append(lbl)
                for k in range(cnt):
                    trips.append(Trip(idx, ds, mk, efare, ebb, eba, ebf, "one_off", lbl, e_coupled, e_coupled))
        else:
            if is_commute_day and not skip_commute:
                for k in range(commute_trips):
                    bb, ba, bf, bb_tr, ba_tr = _make_commute_bus_legs(k, cfg)
                    trips.append(
                        Trip(
                            idx,
                            ds,
                            mk,
                            base_fare,
                            bb,
                            ba,
                            bf,
                            "commute",
                            "去程" if k == 0 else ("回程" if k == 1 else f"通勤{k+1}"),
                            bb_tr,
                            ba_tr,
                        )
                    )
            elif is_commute_day and skip_commute:
                for e in evs:
                    if e.get("action") == "skip_commute":
                        day_notes.append(str(e.get("label") or "请假/不出门"))

            # 2) 循环周期额外出行
            for r in recurring_rules:
                r_start = str(r.get("start_date") or "")
                r_end = str(r.get("end_date") or "")
                if r_start and ds < r_start:
                    continue
                if r_end and ds > r_end:
                    continue
                if ds in (r.get("excluded_dates") or []):
                    continue
                rk = str(r.get("kind") or "weekdays")
                r_follow = bool(r.get("follow_holidays", False))
                if r_follow and hinfo["is_holiday"]:
                    continue
                matched = False
                if rk == "weekdays":
                    r_wds = set(int(x) for x in (r.get("weekdays") or []))
                    matched = d.weekday() in r_wds
                elif rk == "every_n_days":
                    r_int = max(1, int(r.get("interval_days", 7)))
                    r_anc = _parse_date(r.get("anchor_date") or r.get("start_date"), start_date) or start_date
                    delta = (d - r_anc).days
                    matched = delta >= 0 and delta % r_int == 0
                if matched:
                    rname = str(r.get("name") or "周期行程")
                    day_notes.append(rname)
                    if isinstance(r.get("legs"), list) and r["legs"]:
                        c_trips, c_sb_legs, c_sb_cost = _compile_chain_legs(
                            r["legs"], idx, ds, mk, rname, transfer_disc
                        )
                        for t in c_trips:
                            t.source = "recurring"
                            t.rule_id = str(r.get("id") or "")
                            trips.append(t)
                        extra_standalone_bus_legs += c_sb_legs
                        extra_standalone_bus_cost = round(extra_standalone_bus_cost + c_sb_cost, 2)
                    else:
                        rcnt = max(0, int(r.get("trips", 2)))
                        rfare = max(0.0, float(r.get("fare", base_fare)))
                        rbb = max(0, int(r.get("bus_before", 0)))
                        rba = max(0, int(r.get("bus_after", 0)))
                        rbf = max(0.0, float(r.get("bus_fare", cfg.get("bus_fare", 2.0))))
                        r_coupled = bool(r.get("bus_transfer_coupled", cfg.get("bus_transfer_coupled", True)))
                        for k in range(rcnt):
                            # 若只配了 bus_count，对称分配
                            if "bus_count" in r and rbb == 0 and rba == 0:
                                bc = max(0, int(r.get("bus_count") or 0))
                                bb_k = 1 if (bc >= 1 and k % 2 == 0) else max(0, bc - 1) if bc >= 2 else 0
                                ba_k = (bc - 1) if (bc >= 1 and k % 2 == 0) else (1 if bc >= 1 else 0)
                            else:
                                bb_k, ba_k = rbb, rba
                            trips.append(Trip(idx, ds, mk, rfare, bb_k, ba_k, rbf, "recurring", rname, r_coupled, r_coupled, rule_id=str(r.get("id") or "")))

            # 3) 单次额外行程
            for e in add_evs:
                cnt = max(0, int(e.get("trips", 1)))
                efare = max(0.0, float(e.get("fare", base_fare)))
                ebf = max(0.0, float(e.get("bus_fare", cfg.get("bus_fare", 2.0))))
                ebb = max(0, int(e.get("bus_before", 0)))
                eba = max(0, int(e.get("bus_after", 0)))
                e_coupled = bool(e.get("bus_transfer_coupled", cfg.get("bus_transfer_coupled", True)))
                lbl = str(e.get("label") or "临时出行")
                day_notes.append(lbl)
                for k in range(cnt):
                    if "bus_count" in e and ebb == 0 and eba == 0:
                        bc = max(0, int(e.get("bus_count") or 0))
                        bb_k = 1 if (bc >= 1 and k % 2 == 0) else max(0, bc - 1) if bc >= 2 else 0
                        ba_k = (bc - 1) if (bc >= 1 and k % 2 == 0) else (1 if bc >= 1 else 0)
                    else:
                        bb_k, ba_k = ebb, eba
                    trips.append(Trip(idx, ds, mk, efare, bb_k, ba_k, ebf, "one_off", lbl, e_coupled, e_coupled, rule_id=str(e.get("id") or "")))

            # 4) 链式临时行程
            for e in chain_evs:
                legs = e.get("legs") or []
                if not isinstance(legs, list) or not legs:
                    continue
                lbl = str(e.get("label") or "临时行程")
                day_notes.append(lbl)
                c_trips, c_sb_legs, c_sb_cost = _compile_chain_legs(
                    legs, idx, ds, mk, lbl, transfer_disc
                )
                for t in c_trips:
                    t.rule_id = str(e.get("id") or "")
                    trips.append(t)
                extra_standalone_bus_legs += c_sb_legs
                extra_standalone_bus_cost = round(extra_standalone_bus_cost + c_sb_cost, 2)

        if overrides_by_date and (override_cutoff_date is None or ds <= override_cutoff_date):
            day_ov = overrides_by_date.get(ds)
            if isinstance(day_ov, dict):
                for ti, tr in enumerate(trips):
                    ov = day_ov.get(str(ti))
                    if ov is None and ti in day_ov:
                        ov = day_ov.get(ti)
                    if ov in ("pass", "card"):
                        tr.method_override = ov

        standalone_bus = extra_standalone_bus_legs
        standalone_bus_cost = extra_standalone_bus_cost
        if cfg.get("bus_enabled") and is_commute_day and not skip_commute and not replace_evs:
            comm_sb = max(0, int(cfg.get("standalone_bus_per_day", 0)))
            standalone_bus += comm_sb
            standalone_bus_cost = round(standalone_bus_cost + comm_sb * max(0.0, float(cfg.get("bus_fare", 2.0))), 2)

        days.append(
            {
                "idx": idx,
                "date": ds,
                "month": mk,
                "day_of_month": d.day,
                "weekday": d.weekday(),
                "holiday": hinfo,
                "is_commute_day": is_commute_day and not skip_commute and not bool(replace_evs),
                "notes": day_notes,
                "trips": trips,
                "standalone_bus_legs": standalone_bus,
                "standalone_bus_cost": standalone_bus_cost,
            }
        )

    return days, holiday_meta


def _simulate_window_with_pass_set(
    days: List[Dict[str, Any]],
    a: int,
    b: int,
    pass_trip_indices: set,
    m_in: float,
    threshold: float,
    discount: float,
    transfer_disc: float,
    record_details: bool = False,
) -> Tuple[float, float, List[Dict[str, Any]]]:
    """
    在窗口 [a, b] 内，给定哪些局部序号行程使用次卡，按时间顺序精确模拟现金花费和期末当月累计 m_out。
    """
    m = m_in
    total_cash = 0.0
    local_idx = 0
    details: List[Dict[str, Any]] = []
    prev_month = days[a]["month"] if a <= b else ""

    for di in range(a, b + 1):
        day = days[di]
        if day["month"] != prev_month:
            m = 0.0
            prev_month = day["month"]
        for ti, tr in enumerate(day["trips"]):
            tc = _trip_costs(tr, m, threshold, discount, transfer_disc)
            if tr.bus_before_legs is not None or tr.bus_after_legs is not None:
                bus_raw = round(
                    sum(max(0.0, float(x.get("fare") or 0.0)) for x in (tr.bus_before_legs or []))
                    + sum(max(0.0, float(x.get("fare") or 0.0)) for x in (tr.bus_after_legs or [])),
                    2,
                )
            else:
                bus_raw = round((tr.bus_before + tr.bus_after) * float(tr.bus_fare or 0.0), 2)
            use_pass = local_idx in pass_trip_indices
            ov = tr.method_override
            override_unmet = (ov == "pass" and not use_pass)
            if use_pass:
                cash = tc["pass_cash"]
                total_cash += cash
                if record_details:
                    details.append(
                        {
                            "day_idx": di,
                            "trip_idx": ti,
                            "date": day["date"],
                            "method": "pass",
                            "method_override": ov,
                            "override_unmet": False,
                            "fare": tr.fare,
                            "bus_before": tr.bus_before,
                            "bus_after": tr.bus_after,
                            "bus_fare": tr.bus_fare,
                            "bus_raw": bus_raw,
                            "cash": cash,
                            "metro_cash": 0.0,
                            "bus_cash": tc["pass_bus"],
                            "transfer_saved": tc["pass_transfer_saved"],
                            "month_disc_saved": 0.0,
                            "m_after": m,
                            "source": tr.source,
                            "label": tr.label,
                        }
                    )
            else:
                cash = tc["card_total"]
                total_cash += cash
                m = tc["card_m_next"]
                if record_details:
                    details.append(
                        {
                            "day_idx": di,
                            "trip_idx": ti,
                            "date": day["date"],
                            "method": "card",
                            "method_override": ov,
                            "override_unmet": override_unmet,
                            "fare": tr.fare,
                            "bus_before": tr.bus_before,
                            "bus_after": tr.bus_after,
                            "bus_fare": tr.bus_fare,
                            "bus_raw": bus_raw,
                            "cash": cash,
                            "metro_cash": tc["card_metro"],
                            "bus_cash": tc["card_bus"],
                            "transfer_saved": tc["card_transfer_saved"],
                            "month_disc_saved": tc["card_month_disc_saved"],
                            "m_after": m,
                            "source": tr.source,
                            "label": tr.label,
                        }
                    )
            local_idx += 1

    return round(total_cash, 2), round(m, 2), details


def _best_window_allocation(
    days: List[Dict[str, Any]],
    a: int,
    b: int,
    rides_cap: int,
    m_in: float,
    threshold: float,
    discount: float,
    transfer_disc: float,
    allow_mixing: bool,
    record_details: bool = False,
) -> Tuple[float, float, int, List[Dict[str, Any]]]:
    """
    计算在持卡窗口 [a, b]（剩余次数 rides_cap）内的最优单趟分配。
    返回 (cash_cost, m_out, rides_used, trip_details)。
    """
    # 收集窗口内所有行程
    win_trips: List[Tuple[int, Trip]] = []
    idx_local = 0
    for di in range(a, b + 1):
        for tr in days[di]["trips"]:
            win_trips.append((idx_local, tr))
            idx_local += 1

    if not win_trips or rides_cap <= 0:
        cash, m_out, det = _simulate_window_with_pass_set(
            days, a, b, set(), m_in, threshold, discount, transfer_disc, record_details
        )
        return cash, m_out, 0, det

    forced_pass: List[int] = []
    auto_trips: List[Tuple[int, Trip]] = []
    for li, tr in win_trips:
        if tr.method_override == "pass":
            forced_pass.append(li)
        elif tr.method_override == "card":
            continue
        else:
            auto_trips.append((li, tr))

    base_pass = forced_pass[:rides_cap]
    rem_cap = max(0, rides_cap - len(base_pass))

    if not allow_mixing:
        # 省心模式：强制次卡优先，剩余次数按时间顺序分配给未强制交通卡的行程
        use_set = set(base_pass)
        for li, _ in auto_trips[:rem_cap]:
            use_set.add(li)
        cash, m_out, det = _simulate_window_with_pass_set(
            days, a, b, use_set, m_in, threshold, discount, transfer_disc, record_details
        )
        return cash, m_out, len(use_set), det

    # 精细混用模式：强制次卡优先，剩余次数分配给「刷次卡相对交通卡省钱最多」的自动行程
    scored: List[Tuple[float, float, int]] = []
    for li, tr in auto_trips:
        tc_full = _trip_costs(tr, 0.0, threshold, discount, transfer_disc)
        sav = tc_full["saving_if_pass"]
        if sav > 0:
            scored.append((sav, tc_full["metro_base_card"], li))

    # 省钱最多优先；省钱相同时优先把不带公交/高原价且更早的放次卡
    scored.sort(key=lambda x: (-x[0], -x[1], x[2]))
    k_max = min(rem_cap, len(scored))
    base_set = set(base_pass)
    cand_sets = [base_set | set(x[2] for x in scored[:k_max])]

    # 边界增强：当某些低价/带公交趟次留在交通卡时，可能刚好凑满当月90元拿9折；
    # 尝试少用 1~3 次次卡（腾给交通卡冲90元），取现金最低者（不动强制次卡）
    if k_max > 0 and k_max == len(scored):
        for drop in (1, 2, 3):
            if k_max - drop >= 0:
                cand_sets.append(base_set | set(x[2] for x in scored[: k_max - drop]))

    best_cash = 1e18
    best_m = 0.0
    best_set: set = set()
    for pset in cand_sets:
        c, mo, _ = _simulate_window_with_pass_set(
            days, a, b, pset, m_in, threshold, discount, transfer_disc, False
        )
        # 若现金相同，保留 m_out 更大或用卡次数更合理的
        if c < best_cash - 1e-6 or (abs(c - best_cash) <= 1e-6 and mo > best_m):
            best_cash = c
            best_m = mo
            best_set = pset

    if record_details:
        best_cash, best_m, det = _simulate_window_with_pass_set(
            days, a, b, best_set, m_in, threshold, discount, transfer_disc, True
        )
    else:
        det = []
    return best_cash, best_m, len(best_set), det


def _prune_pareto(states: Dict[int, Tuple[float, Any]]) -> Dict[int, Tuple[float, Any]]:
    """
    帕累托剪枝：在同一天，若 m2 >= m1 且 cost2 <= cost1，则状态 1 严格劣于状态 2（进度更少还更贵）。
    """
    if len(states) <= 2:
        return states
    # 按 m 从大到小排序，只保留 cost 严格递减的前沿
    items = sorted(states.items(), key=lambda kv: -kv[0])
    out: Dict[int, Tuple[float, Any]] = {}
    min_cost_so_far = 1e18
    for m_key, val in items:
        cost = val[0]
        if cost < min_cost_so_far - 1e-6:
            out[m_key] = val
            min_cost_so_far = cost
    return out


def _candidate_end_days(
    days: List[Dict[str, Any]],
    a: int,
    max_end: int,
    rides_cap: int,
    allow_mixing: bool,
) -> List[int]:
    """
    持卡从第 a 天激活，最晚有效期至 max_end = min(N-1, a + valid_days - 1)。
    若在 max_end 之前次数就可能用尽，允许在次数用尽当日提前结束并次日续购新卡。
    """
    ends = [max_end]
    if rides_cap <= 0:
        return ends
    cum = 0
    first_exhaust: Optional[int] = None
    for di in range(a, max_end + 1):
        cum += sum(1 for tr in days[di]["trips"] if tr.method_override != "card")
        if cum >= rides_cap:
            first_exhaust = di
            break
    if first_exhaust is not None and first_exhaust < max_end:
        ends.append(first_exhaust)
        if allow_mixing:
            # 混用时可能跳过若干低价/公交趟，多往后看几天作为提前用尽候选
            for extra in (1, 2, 4, 7):
                cand = first_exhaust + extra
                if cand < max_end:
                    ends.append(cand)
    return sorted(set(ends))


def _precompute_day_trips(
    days: List[Dict[str, Any]],
    threshold: float,
    discount: float,
    transfer_disc: float,
) -> List[List[Tuple[float, float, float, float, float, float, int]]]:
    """
    为每天每趟行程预计算常量元组：
    (card_total_full, card_metro_full, card_total_disc, card_metro_disc, pass_cash, saving_full, forced_code)
    forced_code: 0=自动, 1=强制次卡, -1=强制交通卡
    大幅加速 DP 内层模拟。
    """
    out: List[List[Tuple[float, float, float, float, float, float, int]]] = []
    for day in days:
        arr = []
        for tr in day["trips"]:
            c0 = _trip_costs(tr, 0.0, threshold, discount, transfer_disc)
            c1 = _trip_costs(tr, threshold, threshold, discount, transfer_disc)
            fcode = 1 if tr.method_override == "pass" else (-1 if tr.method_override == "card" else 0)
            arr.append(
                (
                    c0["card_total"],
                    c0["card_metro"],
                    c1["card_total"],
                    c1["card_metro"],
                    c0["pass_cash"],
                    c0["saving_if_pass"],
                    fcode,
                )
            )
        out.append(arr)
    return out


def _fast_sim_window(
    day_months: List[str],
    pre_trips: List[List[Tuple[float, float, float, float, float, float, int]]],
    a: int,
    b: int,
    pass_set: set,
    m_in: float,
    threshold: float,
) -> Tuple[float, float]:
    m = m_in
    total = 0.0
    li = 0
    prev_m = day_months[a]
    th_eps = threshold - 1e-6
    for di in range(a, b + 1):
        dm = day_months[di]
        if dm != prev_m:
            m = 0.0
            prev_m = dm
        for c_full, cm_full, c_disc, cm_disc, p_cash, _, _ in pre_trips[di]:
            if li in pass_set:
                total += p_cash
            else:
                if m >= th_eps:
                    total += c_disc
                    m = threshold
                else:
                    total += c_full
                    m += cm_full
                    if m > threshold:
                        m = threshold
            li += 1
    return round(total, 2), round(m, 2)


def _solve_dp(
    days_full: List[Dict[str, Any]],
    horizon_n: int,
    policy: Dict[str, Any],
    allowed_tiers: List[Dict[str, Any]],
    *,
    allow_mixing: bool,
    existing_pass: Optional[Dict[str, Any]] = None,
    initial_month_spend: float = 0.0,
) -> Dict[str, Any]:
    """
    核心稀疏状态动态规划（含预计算与窗口记忆化）：返回最优策略的完整动作链、每日明细与统计。
    """
    days = days_full[:horizon_n]
    n = len(days)
    valid_days = int(policy.get("valid_days", 31))
    threshold = float(policy.get("monthly_threshold", 90.0))
    discount = float(policy.get("monthly_discount", 0.9))
    transfer_disc = float(policy.get("bus_transfer_discount", 1.0))

    day_months = [d["month"] for d in days]
    pre_trips = _precompute_day_trips(days, threshold, discount, transfer_disc)

    # 缓存窗口内按省钱排序的行程列表 & 候选 pass_set
    cand_cache: Dict[Tuple[int, int, int], List[Tuple[set, int]]] = {}
    win_eval_cache: Dict[Tuple[int, int, int, int], Tuple[float, float, int]] = {}

    def _get_window_eval(a: int, b: int, rides_cap: int, m_int: int) -> Tuple[float, float, int]:
        ck = (a, b, rides_cap, m_int)
        hit = win_eval_cache.get(ck)
        if hit is not None:
            return hit

        pk = (a, b, rides_cap)
        cands = cand_cache.get(pk)
        if cands is None:
            forced_pass: List[int] = []
            auto_list: List[Tuple[float, float, int]] = []
            li = 0
            for di in range(a, b + 1):
                for _, cm_full, _, _, _, sav, fcode in pre_trips[di]:
                    if fcode == 1:
                        forced_pass.append(li)
                    elif fcode == 0:
                        auto_list.append((sav, cm_full, li))
                    li += 1
            base_pass = forced_pass[:rides_cap]
            base_set = set(base_pass)
            rem_cap = max(0, rides_cap - len(base_pass))

            if not allow_mixing:
                pset = base_set | set(x[2] for x in auto_list[:rem_cap])
                cands = [(pset, len(pset))]
            else:
                scored = [x for x in auto_list if x[0] > 0]
                scored.sort(key=lambda x: (-x[0], -x[1], x[2]))
                k_max = min(rem_cap, len(scored))
                full_set = base_set | set(x[2] for x in scored[:k_max])
                cands = [(full_set, len(full_set))]
                if k_max > 0 and k_max == len(scored):
                    for drop in (1, 2, 3):
                        if k_max - drop >= 0:
                            ps = base_set | set(x[2] for x in scored[: k_max - drop])
                            cands.append((ps, len(ps)))
            cand_cache[pk] = cands

        best_c = 1e18
        best_mo = 0.0
        best_u = 0
        for pset, u in cands:
            c, mo = _fast_sim_window(day_months, pre_trips, a, b, pset, float(m_int), threshold)
            if c < best_c - 1e-6 or (abs(c - best_c) <= 1e-6 and mo > best_mo):
                best_c = c
                best_mo = mo
                best_u = u
        res = (best_c, best_mo, best_u)
        win_eval_cache[ck] = res
        return res

    m0 = int(round(min(threshold, max(0.0, float(initial_month_spend)))))
    dp: List[Dict[int, Tuple[float, Any]]] = [{} for _ in range(n + 1)]

    def _relax(t_next: int, m_next_raw: float, total_cost: float, bp: Any) -> None:
        if t_next < n and t_next > 0 and day_months[t_next] != day_months[t_next - 1]:
            m_key = 0
        else:
            m_key = int(round(min(threshold, max(0.0, m_next_raw))))
        cur = dp[t_next].get(m_key)
        if cur is None or total_cost < cur[0] - 1e-6:
            dp[t_next][m_key] = (round(total_cost, 2), bp)

    # 1) 处理第 0 天已有次卡（沉没成本=0，优先走完或提前用完）
    if existing_pass and existing_pass.get("end_idx", -1) >= 0 and existing_pass.get("remaining_rides", 0) > 0:
        ex_end_max = min(n - 1, int(existing_pass["end_idx"]))
        ex_rides = int(existing_pass["remaining_rides"])
        for e in _candidate_end_days(days, 0, ex_end_max, ex_rides, allow_mixing):
            cash, m_out, used = _get_window_eval(0, e, ex_rides, m0)
            if e < ex_end_max and used < ex_rides:
                continue
            bp = ("existing_pass", 0, e, m0, existing_pass, used, cash)
            _relax(e + 1, m_out, cash, bp)
        if not any(dp[t] for t in range(1, n + 1)):
            dp[0][m0] = (0.0, None)
    else:
        dp[0][m0] = (0.0, None)

    empty_set: set = set()

    # 2) 主 DP 循环
    for t in range(n):
        if not dp[t]:
            continue
        dp[t] = _prune_pareto(dp[t])
        has_trips_today = len(pre_trips[t]) > 0

        for m_int, (base_cost, _) in dp[t].items():
            # Action A: 当天不开卡，全刷交通卡
            day_cash, m_after_day = _fast_sim_window(
                day_months, pre_trips, t, t, empty_set, float(m_int), threshold
            )
            _relax(
                t + 1,
                m_after_day,
                base_cost + day_cash,
                ("card_day", t, t, m_int, None, 0, day_cash),
            )

            # Action B: 当天激活某档新次卡
            if not has_trips_today or not allowed_tiers:
                continue

            max_end = min(n - 1, t + valid_days - 1)
            for tier in allowed_tiers:
                rides_cap = int(tier["rides"])
                price = float(tier["price"])
                for e in _candidate_end_days(days, t, max_end, rides_cap, allow_mixing):
                    win_cash, m_out, used = _get_window_eval(t, e, rides_cap, m_int)
                    if e < max_end and used < rides_cap:
                        continue
                    if used == 0:
                        continue
                    _relax(
                        e + 1,
                        m_out,
                        base_cost + price + win_cash,
                        ("buy_pass", t, e, m_int, tier, used, win_cash),
                    )

    # 3) 回溯最优解
    if not dp[n]:
        raise RuntimeError("DP 未找到可行路径")
    best_m = min(dp[n].keys(), key=lambda mk: dp[n][mk][0])
    actions: List[Tuple[Any, ...]] = []
    cur_t = n
    cur_m = best_m
    while cur_t > 0:
        bp = dp[cur_t][cur_m][1]
        if bp is None:
            break
        actions.append(bp)
        _, a, _, prev_m, _, _, _ = bp
        cur_t = a
        cur_m = prev_m
    actions.reverse()

    days_used, actions_used = _extend_final_pass_actions(days_full, horizon_n, valid_days, actions)
    return _materialize_result(days_used, policy, actions_used, allow_mixing, initial_month_spend, horizon_n)


def _simulate_fixed_strategy(
    days_full: List[Dict[str, Any]],
    horizon_n: int,
    policy: Dict[str, Any],
    mode: str,
    tier: Optional[Dict[str, Any]],
    *,
    existing_pass: Optional[Dict[str, Any]] = None,
    initial_month_spend: float = 0.0,
) -> Dict[str, Any]:
    """
    模拟对照基准策略：
      - card_only: 全年纯刷交通卡
      - continuous: 到期或用完立即无缝续买固定单档次卡（持卡期间全刷次卡）
      - monthly_first: 每个自然月1日固定买固定单档次卡（首月从start_date或已有卡结束后的下个1日开始）
    """
    days = days_full[:horizon_n]
    n = len(days)
    valid_days = int(policy.get("valid_days", 31))
    threshold = float(policy.get("monthly_threshold", 90.0))
    discount = float(policy.get("monthly_discount", 0.9))
    transfer_disc = float(policy.get("bus_transfer_discount", 1.0))

    actions: List[Tuple[Any, ...]] = []
    t = 0
    m_curr = float(min(threshold, max(0.0, float(initial_month_spend))))

    # 已有次卡先走完
    if existing_pass and existing_pass.get("end_idx", -1) >= 0 and existing_pass.get("remaining_rides", 0) > 0:
        ex_end_max = min(n - 1, int(existing_pass["end_idx"]))
        ex_rides = int(existing_pass["remaining_rides"])
        # 找到用尽日或到期日
        cum = 0
        e = ex_end_max
        for di in range(0, ex_end_max + 1):
            cum += sum(1 for tr in days[di]["trips"] if tr.method_override != "card")
            if cum >= ex_rides:
                e = di
                break
        cash, m_out, used, _ = _best_window_allocation(
            days, 0, e, ex_rides, m_curr, threshold, discount, transfer_disc, False, False
        )
        actions.append(("existing_pass", 0, e, int(round(m_curr)), existing_pass, used, cash))
        t = e + 1
        if t < n and days[t]["month"] != days[e]["month"]:
            m_curr = 0.0
        else:
            m_curr = m_out

    bought_months = set()
    while t < n:
        if t > 0 and days[t]["month"] != days[t - 1]["month"]:
            m_curr = 0.0

        should_buy = False
        if mode == "continuous" and tier is not None:
            # 遇到有行程的日子立刻开新卡
            if len(days[t]["trips"]) > 0:
                should_buy = True
        elif mode == "monthly_first" and tier is not None:
            # 每个自然月固定开1张（优先月初无卡的首个自然日）
            if days[t]["month"] not in bought_months:
                should_buy = True
                bought_months.add(days[t]["month"])

        if should_buy and tier is not None:
            max_end = min(n - 1, t + valid_days - 1)
            rides_cap = int(tier["rides"])
            if mode == "continuous":
                cum = 0
                e = max_end
                for di in range(t, max_end + 1):
                    cum += sum(1 for tr in days[di]["trips"] if tr.method_override != "card")
                    if cum >= rides_cap:
                        e = di
                        break
            else:
                # monthly_first: 持卡到当月最后一天或31天到期
                e = max_end
                # 若下个月1日在 max_end 之前，且未用完，则持有至到期日；但31天通常覆盖整月
            cash, m_out, used, _ = _best_window_allocation(
                days, t, e, rides_cap, m_curr, threshold, discount, transfer_disc, False, False
            )
            actions.append(("buy_pass", t, e, int(round(m_curr)), tier, used, cash))
            t = e + 1
            m_curr = m_out
        else:
            day_cash, m_out, _ = _simulate_window_with_pass_set(
                days, t, t, set(), m_curr, threshold, discount, transfer_disc, False
            )
            actions.append(("card_day", t, t, int(round(m_curr)), None, 0, day_cash))
            t += 1
            m_curr = m_out

    days_used, actions_used = _extend_final_pass_actions(days_full, horizon_n, valid_days, actions)
    return _materialize_result(days_used, policy, actions_used, False, initial_month_spend, horizon_n)


def _extend_final_pass_actions(
    days_full: List[Dict[str, Any]],
    horizon_n: int,
    valid_days: int,
    actions: List[Tuple[Any, ...]],
) -> Tuple[List[Dict[str, Any]], List[Tuple[Any, ...]]]:
    """
    若方案最后一张次卡的自然到期日超出 horizon_n，则将该方案的测算区间顺延至该张卡用尽或自然到期日，
    避免因 365 天硬截断导致最后一张卡只算成本不算后半段收益。
    """
    if not actions:
        return days_full[:horizon_n], actions
    last = actions[-1]
    kind, a, b, prev_m, obj, used, cash = last
    if kind not in ("buy_pass", "existing_pass") or b < horizon_n - 1:
        return days_full[:horizon_n], actions

    if kind == "existing_pass":
        rides_cap = int(obj.get("remaining_rides") or 0)
        nat_end_idx = int(obj.get("end_idx") or b)
    else:
        rides_cap = int(obj.get("rides") or 0)
        nat_end_idx = a + valid_days - 1

    ext_max = min(len(days_full) - 1, nat_end_idx)
    if ext_max <= b:
        return days_full[:horizon_n], actions

    # 若在 ext_max 之前次卡已经用满次数，则顺延至用尽日；否则顺延至自然到期日
    cum = 0
    new_b = ext_max
    for di in range(a, ext_max + 1):
        cum += sum(1 for tr in days_full[di]["trips"] if tr.method_override != "card")
        if rides_cap > 0 and cum >= rides_cap:
            new_b = di
            break
    if new_b <= b:
        return days_full[:horizon_n], actions

    new_actions = list(actions[:-1]) + [(kind, a, new_b, prev_m, obj, used, cash)]
    return days_full[: new_b + 1], new_actions


def _materialize_result(
    days: List[Dict[str, Any]],
    policy: Dict[str, Any],
    actions: List[Tuple[Any, ...]],
    allow_mixing: bool,
    initial_month_spend: float,
    base_horizon_days: int = 365,
) -> Dict[str, Any]:
    """
    将动作序列还原为详细的日历数据、购卡/激活/到期列表和月度/年度统计。
    """
    n = len(days)
    valid_days = int(policy.get("valid_days", 31))
    buy_before_max = int(policy.get("buy_before_max_days", 7))
    threshold = float(policy.get("monthly_threshold", 90.0))
    discount = float(policy.get("monthly_discount", 0.9))
    transfer_disc = float(policy.get("bus_transfer_discount", 1.0))

    calendar_days: List[Dict[str, Any]] = []
    for day in days:
        calendar_days.append(
            {
                "idx": day["idx"],
                "date": day["date"],
                "month": day["month"],
                "weekday": day["weekday"],
                "holiday_tag": day["holiday"]["tag"],
                "holiday_name": day["holiday"]["holiday_name"],
                "is_holiday": day["holiday"]["is_holiday"],
                "is_makeup_workday": day["holiday"]["is_makeup_workday"],
                "notes": day["notes"],
                "trips": [],
                "day_mode": "none",  # none | pass | card | mixed
                "pass_rides": 0,
                "card_rides": 0,
                "bus_legs": 0,
                "cash_cost": 0.0,
                "metro_cash": 0.0,
                "bus_cash": 0.0,
                "pass_purchase_cost": 0.0,
                "pass_events": [],  # [{type: "activate"|"buy_window"|"expire"|"exhaust"|"existing", ...}]
                "active_pass_id": None,
                "active_pass_name": "",
                "pass_remaining_after": None,
                "has_manual_override": False,
            }
        )

    passes_schedule: List[Dict[str, Any]] = []
    total_pass_cost = 0.0
    total_metro_card_cash = 0.0
    total_bus_cash = 0.0
    total_pass_rides = 0
    total_card_rides = 0
    total_bus_legs = 0
    total_transfer_saved = 0.0
    total_month_disc_saved = 0.0

    m_run = float(min(threshold, max(0.0, float(initial_month_spend))))
    prev_month = days[0]["month"] if n > 0 else ""

    pass_seq = 0
    for act in actions:
        kind, a, b, _, obj, _, _ = act
        if a > 0 and days[a]["month"] != prev_month:
            m_run = 0.0

        if kind == "card_day":
            _, m_run, dets = _simulate_window_with_pass_set(
                days, a, b, set(), m_run, threshold, discount, transfer_disc, True
            )
            prev_month = days[b]["month"]
            for d_item in dets:
                cd = calendar_days[d_item["day_idx"]]
                cd["trips"].append(d_item)
                cd["card_rides"] += 1
                cd["bus_legs"] += d_item["bus_before"] + d_item["bus_after"]
                cd["cash_cost"] = round(cd["cash_cost"] + d_item["cash"], 2)
                cd["metro_cash"] = round(cd["metro_cash"] + d_item["metro_cash"], 2)
                cd["bus_cash"] = round(cd["bus_cash"] + d_item["bus_cash"], 2)
                total_metro_card_cash += d_item["metro_cash"]
                total_bus_cash += d_item["bus_cash"]
                total_card_rides += 1
                total_bus_legs += d_item["bus_before"] + d_item["bus_after"]
                total_transfer_saved += d_item["transfer_saved"]
                total_month_disc_saved += d_item["month_disc_saved"]
        else:
            is_existing = kind == "existing_pass"
            pass_seq += 1
            rides_cap = int(obj["remaining_rides"] if is_existing else obj["rides"])
            price = 0.0 if is_existing else float(obj["price"])
            tier_name = str(obj.get("name") or ("已有次卡" if is_existing else "次卡"))
            tier_id = str(obj.get("id") or ("existing" if is_existing else ""))

            _, m_run, used, dets = _best_window_allocation(
                days, a, b, rides_cap, m_run, threshold, discount, transfer_disc, allow_mixing, True
            )
            prev_month = days[b]["month"]
            total_pass_cost += price

            act_date = _parse_date(days[a]["date"])
            assert act_date is not None
            if is_existing:
                natural_exp_str = str(obj.get("expiry_date") or days[b]["date"])
                buy_earliest_str = ""
            else:
                natural_exp_date = act_date + timedelta(days=valid_days - 1)
                natural_exp_str = _fmt_date(natural_exp_date)
                buy_earliest_str = _fmt_date(act_date - timedelta(days=buy_before_max))

            actual_end_str = days[b]["date"]
            exhausted_early = (used >= rides_cap) and (actual_end_str < natural_exp_str)

            # 标注持卡区间与起止事件
            rem = rides_cap
            if not is_existing:
                calendar_days[a]["pass_purchase_cost"] = round(
                    calendar_days[a]["pass_purchase_cost"] + price, 2
                )
                calendar_days[a]["pass_events"].append(
                    {
                        "type": "activate",
                        "seq": pass_seq,
                        "tier_id": tier_id,
                        "tier_name": tier_name,
                        "price": price,
                        "rides": rides_cap,
                        "buy_earliest": buy_earliest_str,
                        "buy_latest": days[a]["date"],
                        "expiry_date": natural_exp_str,
                    }
                )
            else:
                calendar_days[a]["pass_events"].append(
                    {
                        "type": "existing",
                        "seq": pass_seq,
                        "tier_id": tier_id,
                        "tier_name": tier_name,
                        "rides": rides_cap,
                        "expiry_date": natural_exp_str,
                    }
                )

            # 标注到期 / 用尽日
            calendar_days[b]["pass_events"].append(
                {
                    "type": "exhaust" if exhausted_early else "expire",
                    "seq": pass_seq,
                    "tier_name": tier_name,
                    "used": used,
                    "rides": rides_cap,
                    "natural_expiry": natural_exp_str,
                }
            )

            dets_by_day: Dict[int, List[Dict[str, Any]]] = {}
            for d_item in dets:
                dets_by_day.setdefault(d_item["day_idx"], []).append(d_item)

            for di in range(a, b + 1):
                cd = calendar_days[di]
                cd["active_pass_id"] = pass_seq
                cd["active_pass_name"] = tier_name
                for d_item in dets_by_day.get(di) or []:
                    cd["trips"].append(d_item)
                    if d_item["method"] == "pass":
                        cd["pass_rides"] += 1
                        rem -= 1
                        total_pass_rides += 1
                    else:
                        cd["card_rides"] += 1
                        total_card_rides += 1
                    cd["bus_legs"] += d_item["bus_before"] + d_item["bus_after"]
                    cd["cash_cost"] = round(cd["cash_cost"] + d_item["cash"], 2)
                    cd["metro_cash"] = round(cd["metro_cash"] + d_item["metro_cash"], 2)
                    cd["bus_cash"] = round(cd["bus_cash"] + d_item["bus_cash"], 2)
                    total_metro_card_cash += d_item["metro_cash"]
                    total_bus_cash += d_item["bus_cash"]
                    total_bus_legs += d_item["bus_before"] + d_item["bus_after"]
                    total_transfer_saved += d_item["transfer_saved"]
                    total_month_disc_saved += d_item["month_disc_saved"]
                cd["pass_remaining_after"] = rem

            passes_schedule.append(
                {
                    "seq": pass_seq,
                    "is_existing": is_existing,
                    "tier_id": tier_id,
                    "tier_name": tier_name,
                    "price": price,
                    "rides_total": rides_cap,
                    "rides_used": used,
                    "rides_wasted": max(0, rides_cap - used),
                    "effective_unit_price": round(price / used, 2) if (not is_existing and used > 0) else 0.0,
                    "buy_earliest": buy_earliest_str,
                    "activate_date": days[a]["date"],
                    "end_date": actual_end_str,
                    "natural_expiry": natural_exp_str,
                    "exhausted_early": exhausted_early,
                }
            )

    # 汇总每日 mode 和月度统计（并叠加与地铁去耦的独立公交费用/次数）
    monthly_map: Dict[str, Dict[str, Any]] = {}
    for idx_d, cd in enumerate(calendar_days):
        sb_legs = int(days[idx_d].get("standalone_bus_legs") or 0)
        sb_cost = float(days[idx_d].get("standalone_bus_cost") or 0.0)
        if sb_legs > 0:
            cd["bus_legs"] += sb_legs
            cd["bus_cash"] = round(cd["bus_cash"] + sb_cost, 2)
            cd["cash_cost"] = round(cd["cash_cost"] + sb_cost, 2)
            total_bus_legs += sb_legs
            total_bus_cash += sb_cost
        if cd["pass_rides"] > 0 and cd["card_rides"] > 0:
            cd["day_mode"] = "mixed"
        elif cd["pass_rides"] > 0:
            cd["day_mode"] = "pass"
        elif cd["card_rides"] > 0:
            cd["day_mode"] = "card"
        else:
            cd["day_mode"] = "none"
        cd["has_manual_override"] = any(bool(t.get("method_override")) for t in cd["trips"])

        mk = cd["month"]
        if mk not in monthly_map:
            monthly_map[mk] = {
                "month": mk,
                "days_count": 0,
                "travel_days": 0,
                "pass_rides": 0,
                "card_rides": 0,
                "bus_legs": 0,
                "pass_cost": 0.0,
                "metro_cash": 0.0,
                "bus_cash": 0.0,
                "total_cost": 0.0,
                "pass_purchases": [],
            }
        mm = monthly_map[mk]
        mm["days_count"] += 1
        if cd["pass_rides"] + cd["card_rides"] > 0:
            mm["travel_days"] += 1
        mm["pass_rides"] += cd["pass_rides"]
        mm["card_rides"] += cd["card_rides"]
        mm["bus_legs"] += cd["bus_legs"]
        mm["pass_cost"] = round(mm["pass_cost"] + cd["pass_purchase_cost"], 2)
        mm["metro_cash"] = round(mm["metro_cash"] + cd["metro_cash"], 2)
        mm["bus_cash"] = round(mm["bus_cash"] + cd["bus_cash"], 2)
        mm["total_cost"] = round(mm["pass_cost"] + mm["metro_cash"] + mm["bus_cash"], 2)
        for ev in cd["pass_events"]:
            if ev["type"] == "activate":
                mm["pass_purchases"].append(f"{cd['date']} 激活{ev['tier_name']}(¥{ev['price']:.0f})")

    total_cost = round(total_pass_cost + total_metro_card_cash + total_bus_cash, 2)
    # 365 天精确折算为 12.00 个月；超出 365 天的顺延天数按同比例折算月数
    months_equiv = max(0.1, n / (365.0 / 12.0))
    total_metro_rides = total_pass_rides + total_card_rides

    tier_counts: Dict[str, int] = {}
    for ps in passes_schedule:
        if not ps["is_existing"]:
            tier_counts[ps["tier_name"]] = tier_counts.get(ps["tier_name"], 0) + 1

    return {
        "stats": {
            "horizon_days": n,
            "base_horizon_days": int(base_horizon_days),
            "extended_days": max(0, n - int(base_horizon_days)),
            "end_date": days[-1]["date"] if days else "",
            "months_equiv": round(months_equiv, 2),
            "total_cost": total_cost,
            "avg_monthly_cost": round(total_cost / months_equiv, 2),
            "pass_purchase_cost": round(total_pass_cost, 2),
            "metro_card_cost": round(total_metro_card_cash, 2),
            "bus_cost": round(total_bus_cash, 2),
            "total_metro_rides": total_metro_rides,
            "pass_rides": total_pass_rides,
            "card_rides": total_card_rides,
            "bus_legs": total_bus_legs,
            "passes_bought": sum(tier_counts.values()),
            "tier_counts": tier_counts,
            "transfer_saved": round(total_transfer_saved, 2),
            "month_disc_saved": round(total_month_disc_saved, 2),
            "avg_per_metro_ride": round((total_pass_cost + total_metro_card_cash) / total_metro_rides, 2)
            if total_metro_rides > 0
            else 0.0,
        },
        "passes_schedule": passes_schedule,
        "monthly_summary": list(monthly_map.values()),
        "calendar": calendar_days,
    }


def _resolve_existing_pass(
    cfg: Dict[str, Any],
    policy: Dict[str, Any],
    start_date: date,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """
    解析互斥的“已有次卡”配置：
      - mode == "none": 无已有次卡
      - mode == "by_expiry": 仅填到期日 + 剩余次数（无需次卡类型/激活日）
      - mode == "by_activation": 填次卡类型 + 激活日，自动算到期日并估算已用/剩余次数（可手动覆盖）
    """
    mode = str(cfg.get("existing_pass_mode") or "none")
    valid_days = int(policy.get("valid_days", 31))
    tiers_by_id = {t["id"]: t for t in policy["pass_tiers"]}

    if mode == "none":
        return None, {"mode": "none"}

    if mode == "by_expiry":
        exp = _parse_date(cfg.get("existing_expiry_date"))
        if exp is None or exp < start_date:
            return None, {"mode": "by_expiry", "note": "已有次卡已过期或未填写到期日"}
        end_idx = (exp - start_date).days
        raw_rem = cfg.get("existing_remaining_rides")
        if raw_rem is None or str(raw_rem).strip() == "":
            # 未填剩余次数时，按到期前预计通勤趟次粗估
            est_days, _ = build_timeline(cfg, start_date, end_idx + 1)
            rem = sum(len(d["trips"]) for d in est_days)
            estimated = True
        else:
            rem = max(0, int(raw_rem))
            estimated = False
        info = {
            "id": "existing",
            "name": "已有次卡",
            "expiry_date": _fmt_date(exp),
            "end_idx": end_idx,
            "remaining_rides": rem,
            "estimated_remaining": estimated,
        }
        return info, info

    if mode == "by_activation":
        tid = str(cfg.get("existing_tier_id") or "p45")
        tier = tiers_by_id.get(tid) or policy["pass_tiers"][1]
        act = _parse_date(cfg.get("existing_activation_date"))
        if act is None:
            return None, {"mode": "by_activation", "note": "未填写激活日期"}
        exp = act + timedelta(days=valid_days - 1)
        if exp < start_date:
            return None, {
                "mode": "by_activation",
                "expired": True,
                "expiry_date": _fmt_date(exp),
                "note": f"上次 {tier['name']} 已于 {_fmt_date(exp)} 到期",
            }
        end_idx = (exp - start_date).days
        raw_rem = cfg.get("existing_remaining_rides")
        if raw_rem is None or str(raw_rem).strip() == "":
            # 自动回放 [act, start_date - 1] 估算已用次数
            if act < start_date:
                past_days, _ = build_timeline(cfg, act, (start_date - act).days)
                used_est = sum(len(d["trips"]) for d in past_days)
            else:
                used_est = 0
            rem = max(0, int(tier["rides"]) - used_est)
            estimated = True
        else:
            rem = max(0, int(raw_rem))
            used_est = max(0, int(tier["rides"]) - rem)
            estimated = False
        info = {
            "id": tier["id"],
            "name": f"已有{tier['name']}",
            "tier_rides": int(tier["rides"]),
            "activation_date": _fmt_date(act),
            "expiry_date": _fmt_date(exp),
            "end_idx": end_idx,
            "used_estimated": used_est,
            "remaining_rides": rem,
            "estimated_remaining": estimated,
        }
        return info, info

    return None, {"mode": "none"}


def project_profile_progress(profile: Dict[str, Any], as_of: Optional[date] = None) -> Dict[str, Any]:
    """
    载入历史档案时，根据上次保存的建议方案/购卡记录与通勤习惯，
    自动推算截至 today（as_of）的当前持卡状态、预计剩余次数和本月交通卡累计金额。
    """
    today = as_of or date.today()
    cfg = copy.deepcopy(profile.get("config") or {})
    adopted = profile.get("adopted_plan") or {}
    policy = copy.deepcopy(DEFAULT_POLICY)
    if isinstance(cfg.get("policy"), dict):
        policy.update(cfg["policy"])

    projection: Dict[str, Any] = {
        "as_of": _fmt_date(today),
        "has_adopted_plan": bool(adopted),
        "message": "",
        "active_pass": None,
        "estimated_month_spend": float(cfg.get("initial_month_spend") or 0.0),
        "suggested_config_patch": {},
    }

    cal = adopted.get("calendar") or []
    passes = adopted.get("passes_schedule") or []
    if not cal:
        projection["message"] = "已载入你的通勤配置（尚无已采纳的历史开卡进度，可点击计算后保存当前方案）。"
        return projection

    # 查找 today 落在哪张已规划的次卡内
    active_p = None
    today_s = _fmt_date(today)
    for ps in passes:
        if ps.get("activate_date", "") <= today_s <= ps.get("natural_expiry", ""):
            active_p = ps
            break

    # 查找 today 之前最近一天在原方案中的剩余次数 & 当月累计金额
    prev_day_rec = None
    month_spend = 0.0
    today_mk = today.strftime("%Y-%m")
    for cd in cal:
        if cd["date"] < today_s:
            prev_day_rec = cd
            if cd["month"] == today_mk:
                month_spend = round(month_spend + float(cd.get("metro_cash") or 0.0), 2)
        else:
            break

    if active_p:
        rem = active_p.get("rides_total", 0)
        if prev_day_rec and prev_day_rec.get("active_pass_id") == active_p.get("seq"):
            if prev_day_rec.get("pass_remaining_after") is not None:
                rem = int(prev_day_rec["pass_remaining_after"])
        exp_d = _parse_date(active_p.get("natural_expiry"))
        days_left = (exp_d - today).days + 1 if exp_d else 0
        projection["active_pass"] = {
            "tier_id": active_p.get("tier_id"),
            "tier_name": active_p.get("tier_name"),
            "activate_date": active_p.get("activate_date"),
            "expiry_date": active_p.get("natural_expiry"),
            "estimated_remaining_rides": max(0, rem),
            "days_left": max(0, days_left),
        }
        projection["estimated_month_spend"] = month_spend
        if active_p.get("tier_id") and active_p.get("tier_id") != "existing":
            projection["suggested_config_patch"] = {
                "start_date": today_s,
                "existing_pass_mode": "by_activation",
                "existing_tier_id": active_p.get("tier_id"),
                "existing_activation_date": active_p.get("activate_date"),
                "existing_remaining_rides": max(0, rem),
                "initial_month_spend": month_spend,
            }
        else:
            projection["suggested_config_patch"] = {
                "start_date": today_s,
                "existing_pass_mode": "by_expiry",
                "existing_expiry_date": active_p.get("natural_expiry"),
                "existing_remaining_rides": max(0, rem),
                "initial_month_spend": month_spend,
            }
        projection["message"] = (
            f"已接续上次采纳方案：截至 {today_s}，你的 {active_p['tier_name']}（{active_p['activate_date']} 激活）"
            f"预计还剩 {max(0, rem)} 次、距到期还有 {max(0, days_left)} 天（{active_p['natural_expiry']} 到期）；"
            f"本月交通卡已累计地铁消费约 ¥{month_spend:.1f}。可在下方校准或直接点日历注入请假/加趟重算。"
        )
    else:
        projection["estimated_month_spend"] = month_spend
        projection["suggested_config_patch"] = {
            "start_date": today_s,
            "existing_pass_mode": "none",
            "initial_month_spend": month_spend,
        }
        projection["message"] = (
            f"已接续上次方案：截至 {today_s} 当前处于空卡期，本月交通卡已累计约 ¥{month_spend:.1f}，已自动从今日起重排近一年方案。"
        )

    return projection


def match_recurring_rule_on_date(
    r: Dict[str, Any],
    ds: str,
    fallback_anchor_str: str = "",
) -> bool:
    if not r or r.get("enabled") is False:
        return False
    r_start = str(r.get("start_date") or "")
    r_end = str(r.get("end_date") or "")
    if r_start and ds < r_start:
        return False
    if r_end and ds > r_end:
        return False
    if ds in (r.get("excluded_dates") or []):
        return False
    d = _parse_date(ds)
    if d is None:
        return False
    hinfo = get_holiday_service().get_day_info(d)
    if r.get("follow_holidays") and hinfo.get("is_holiday"):
        return False
    rk = str(r.get("kind") or "weekdays")
    if rk == "weekdays":
        return d.weekday() in {int(x) for x in (r.get("weekdays") or [])}
    r_int = max(1, int(r.get("interval_days") or 7))
    r_anc = _parse_date(r.get("anchor_date") or r.get("start_date") or fallback_anchor_str, d) or d
    delta = (d - r_anc).days
    return delta >= 0 and delta % r_int == 0


def _replay_past_window(
    cfg: Dict[str, Any],
    policy: Dict[str, Any],
    start_date: date,
    today_date: date,
    adopted_plan: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """
    回放 [start_date, today_date - 1] 的历史日子：保留每日记录供日历查看与回溯修改，
    并精确推算出“今日早晨”的初始状态（有效次卡到期日/剩余次数 + 当月交通卡累计金额）。
    """
    past_len = (today_date - start_date).days
    if past_len <= 0:
        return None
    clamped_len = min(past_len, 400)
    actual_start = today_date - timedelta(days=clamped_len)
    today_s = _fmt_date(today_date)
    today_mk = today_s[:7]
    threshold = float(policy.get("monthly_threshold", 90.0))
    discount = float(policy.get("monthly_discount", 0.9))
    td = float(policy.get("bus_transfer_discount", 1.0))
    init_m = max(0.0, float(cfg.get("initial_month_spend", 0.0)))
    init_ex, _ = _resolve_existing_pass(cfg, policy, actual_start)
    past_days, _ = build_timeline(cfg, actual_start, clamped_len)

    adopted_passes = []
    if isinstance(adopted_plan, dict) and isinstance(adopted_plan.get("passes_schedule"), list):
        adopted_passes = [
            p for p in adopted_plan["passes_schedule"]
            if not p.get("is_existing") and p.get("activate_date") and str(p["activate_date"]) < today_s
        ]

    past_cal: List[Dict[str, Any]] = []
    active_pass_state: Optional[Dict[str, Any]] = None
    end_m = init_m

    if adopted_passes or init_ex is not None:
        m = init_m
        prev_m = past_days[0]["month"] if past_days else ""
        init_ex_seg: Optional[Dict[str, Any]] = (
            {
                "seq": 0,
                "is_existing": True,
                "tier_id": init_ex.get("id") or "existing",
                "tier_name": init_ex.get("name") or "已有次卡",
                "price": 0.0,
                "expiry_date": init_ex.get("expiry_date") or "",
                "rides_cap": int(init_ex.get("remaining_rides") or 0),
            }
            if init_ex
            else None
        )
        pass_by_start: Dict[str, Dict[str, Any]] = {}
        for idx_p, p in enumerate(adopted_passes):
            pass_by_start[str(p["activate_date"])] = {
                "seq": idx_p + 1,
                "is_existing": False,
                "tier_id": p.get("tier_id") or "p45",
                "tier_name": p.get("tier_name") or "次卡",
                "price": float(p.get("price") or 0.0),
                "expiry_date": str(p.get("natural_expiry") or p.get("end_date") or ""),
                "rides_cap": int(p.get("rides_total") or 0),
            }

        cur_pass_at_end: Optional[Dict[str, Any]] = None
        di = 0
        while di < len(past_days):
            day0 = past_days[di]
            seg_pass: Optional[Dict[str, Any]] = None
            if day0["date"] in pass_by_start:
                seg_pass = pass_by_start[day0["date"]]
            elif di == 0 and init_ex_seg is not None and day0["date"] <= init_ex_seg["expiry_date"]:
                seg_pass = init_ex_seg

            if seg_pass is not None:
                # 找出该张次卡在 past_days 中的连续覆盖区间 [di, seg_end_past]
                seg_end_past = di
                while seg_end_past + 1 < len(past_days):
                    nxt_ds = past_days[seg_end_past + 1]["date"]
                    if nxt_ds > seg_pass["expiry_date"] or nxt_ds in pass_by_start:
                        break
                    seg_end_past += 1

                if day0["month"] != prev_m:
                    m = 0.0
                    prev_m = day0["month"]

                # 若次卡有效期跨过今天，将剩余有效期内的未来行程一并纳入最优单趟分配，
                # 避免低票价/临时注入行程在过去窗口内盲目占掉次卡次数
                spans_future = (seg_end_past == len(past_days) - 1) and (seg_pass["expiry_date"] >= today_s)
                past_slice = past_days[di : seg_end_past + 1]
                if spans_future:
                    exp_d = _parse_date(seg_pass["expiry_date"], today_date) or today_date
                    fut_len = max(1, min(40, (exp_d - today_date).days + 1))
                    fut_days, _ = build_timeline(cfg, today_date, fut_len)
                    span_days = past_slice + fut_days
                else:
                    span_days = past_slice

                _, _, _, span_dets = _best_window_allocation(
                    span_days,
                    0,
                    len(span_days) - 1,
                    seg_pass["rides_cap"],
                    m,
                    threshold,
                    discount,
                    td,
                    True,
                    True,
                )
                dets_by_local: Dict[int, List[Dict[str, Any]]] = {}
                for d_item in span_dets:
                    dets_by_local.setdefault(d_item["day_idx"], []).append(d_item)

                rem = seg_pass["rides_cap"]
                exhausted_logged = False
                for local_di, day in enumerate(past_slice):
                    abs_di = di + local_di
                    if day["month"] != prev_m:
                        m = 0.0
                        prev_m = day["month"]
                    pass_events: List[Dict[str, Any]] = []
                    pass_purchase_cost = 0.0
                    if local_di == 0:
                        if seg_pass["is_existing"]:
                            pass_events.append(
                                {"type": "existing", "tier_name": seg_pass["tier_name"], "expiry_date": seg_pass["expiry_date"]}
                            )
                        else:
                            pass_purchase_cost = seg_pass["price"]
                            pass_events.append(
                                {
                                    "type": "activate",
                                    "tier_name": seg_pass["tier_name"],
                                    "price": seg_pass["price"],
                                    "expiry_date": seg_pass["expiry_date"],
                                }
                            )

                    day_trips: List[Dict[str, Any]] = []
                    pass_rides = 0
                    card_rides = 0
                    bus_legs = int(day.get("standalone_bus_legs") or 0)
                    metro_cash = 0.0
                    bus_cash = float(day.get("standalone_bus_cost") or 0.0)
                    for d_item in dets_by_local.get(local_di) or []:
                        item_copy = dict(d_item)
                        item_copy["day_idx"] = abs_di
                        day_trips.append(item_copy)
                        if item_copy["method"] == "pass":
                            pass_rides += 1
                            rem -= 1
                            if rem == 0 and not exhausted_logged:
                                exhausted_logged = True
                                pass_events.append({"type": "exhaust", "tier_name": seg_pass["tier_name"]})
                        else:
                            card_rides += 1
                        bus_legs += int(item_copy.get("bus_before") or 0) + int(item_copy.get("bus_after") or 0)
                        metro_cash = round(metro_cash + float(item_copy.get("metro_cash") or 0.0), 2)
                        bus_cash = round(bus_cash + float(item_copy.get("bus_cash") or 0.0), 2)
                        m = float(item_copy.get("m_after") or m)

                    if day["date"] == seg_pass["expiry_date"] and rem > 0:
                        pass_events.append({"type": "expire", "tier_name": seg_pass["tier_name"]})
                    mode = "mixed" if (pass_rides > 0 and card_rides > 0) else ("pass" if pass_rides > 0 else ("card" if card_rides > 0 else "rest"))
                    past_cal.append(
                        {
                            "date": day["date"],
                            "month": day["month"],
                            "weekday": day["weekday"],
                            "is_past": True,
                            "holiday_name": day["holiday"].get("holiday_name", ""),
                            "holiday_tag": day["holiday"].get("tag", ""),
                            "notes": day.get("notes") or [],
                            "day_mode": mode,
                            "pass_rides": pass_rides,
                            "card_rides": card_rides,
                            "bus_legs": bus_legs,
                            "metro_cash": metro_cash,
                            "bus_cash": bus_cash,
                            "cash_cost": round(metro_cash + bus_cash, 2),
                            "pass_purchase_cost": pass_purchase_cost,
                            "active_pass_id": seg_pass["seq"],
                            "active_pass_name": seg_pass["tier_name"],
                            "pass_remaining_after": rem,
                            "pass_events": pass_events,
                            "trips": day_trips,
                            "has_manual_override": any(bool(t.get("method_override")) for t in day_trips),
                        }
                    )

                if spans_future and rem > 0:
                    cur_pass_at_end = {
                        "tier_id": seg_pass["tier_id"],
                        "tier_name": seg_pass["tier_name"],
                        "expiry_date": seg_pass["expiry_date"],
                        "remaining": rem,
                    }
                di = seg_end_past + 1
            else:
                # 无次卡覆盖的历史日：全刷交通卡
                day = past_days[di]
                if day["month"] != prev_m:
                    m = 0.0
                    prev_m = day["month"]
                _, m, dets = _simulate_window_with_pass_set(
                    past_days, di, di, set(), m, threshold, discount, td, True
                )
                bus_legs = int(day.get("standalone_bus_legs") or 0)
                metro_cash = 0.0
                bus_cash = float(day.get("standalone_bus_cost") or 0.0)
                for d_item in dets:
                    bus_legs += int(d_item.get("bus_before") or 0) + int(d_item.get("bus_after") or 0)
                    metro_cash = round(metro_cash + float(d_item.get("metro_cash") or 0.0), 2)
                    bus_cash = round(bus_cash + float(d_item.get("bus_cash") or 0.0), 2)
                card_rides = len(dets)
                mode = "card" if card_rides > 0 else "rest"
                past_cal.append(
                    {
                        "date": day["date"],
                        "month": day["month"],
                        "weekday": day["weekday"],
                        "is_past": True,
                        "holiday_name": day["holiday"].get("holiday_name", ""),
                        "holiday_tag": day["holiday"].get("tag", ""),
                        "notes": day.get("notes") or [],
                        "day_mode": mode,
                        "pass_rides": 0,
                        "card_rides": card_rides,
                        "bus_legs": bus_legs,
                        "metro_cash": metro_cash,
                        "bus_cash": bus_cash,
                        "cash_cost": round(metro_cash + bus_cash, 2),
                        "pass_purchase_cost": 0.0,
                        "active_pass_id": None,
                        "active_pass_name": "",
                        "pass_remaining_after": 0,
                        "pass_events": [],
                        "trips": dets,
                        "has_manual_override": any(bool(t.get("method_override")) for t in dets),
                    }
                )
                di += 1

        end_m = round(m, 2) if (past_days and past_days[-1]["month"] == today_mk) else 0.0
        if cur_pass_at_end is not None and cur_pass_at_end["expiry_date"] >= today_s and cur_pass_at_end["remaining"] > 0:
            exp_d = _parse_date(cur_pass_at_end["expiry_date"], today_date) or today_date
            tname = str(cur_pass_at_end["tier_name"] or "次卡")
            active_pass_state = {
                "id": cur_pass_at_end["tier_id"],
                "name": tname if tname.startswith("已有") else f"已有{tname}",
                "expiry_date": cur_pass_at_end["expiry_date"],
                "end_idx": (exp_d - today_date).days,
                "remaining_rides": cur_pass_at_end["remaining"],
            }
    else:
        past_opt = _solve_dp(
            past_days,
            clamped_len,
            policy,
            policy["pass_tiers"],
            allow_mixing=True,
            existing_pass=init_ex,
            initial_month_spend=init_m,
        )
        past_cal = [{**c, "is_past": True} for c in (past_opt.get("calendar") or [])]
        last_day = past_cal[-1] if past_cal else None
        if last_day and last_day.get("month") == today_mk:
            m_sum = 0.0
            for c in reversed(past_cal):
                if c.get("month") != today_mk:
                    break
                m_sum = round(m_sum + float(c.get("metro_cash") or 0.0), 2)
            m_base = init_m if (past_days and past_days[0]["month"] == today_mk) else 0.0
            end_m = min(threshold, round(m_base + m_sum, 2))
        else:
            end_m = 0.0
        active_p = next(
            (p for p in (past_opt.get("passes_schedule") or []) if p.get("activate_date", "") < today_s <= p.get("natural_expiry", "")),
            None,
        )
        if active_p and last_day and int(last_day.get("pass_remaining_after") or 0) > 0:
            exp_d = _parse_date(active_p["natural_expiry"], today_date) or today_date
            active_pass_state = {
                "id": active_p.get("tier_id") or "existing",
                "name": f"已有{active_p.get('tier_name') or '次卡'}",
                "expiry_date": active_p["natural_expiry"],
                "end_idx": (exp_d - today_date).days,
                "remaining_rides": int(last_day["pass_remaining_after"]),
            }

    return {
        "history_start_date": _fmt_date(actual_start),
        "past_calendar": past_cal,
        "today_initial_month_spend": end_m,
        "today_existing_pass": active_pass_state,
    }


def solve_all_strategies(
    cfg: Dict[str, Any],
    today_date: Optional[date] = None,
    adopted_plan: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    一键计算全部对比方案，返回默认最优方案及全部可切换对比项。
    """
    policy = copy.deepcopy(DEFAULT_POLICY)
    if isinstance(cfg.get("policy"), dict):
        for k in ("valid_days", "buy_before_max_days", "monthly_threshold", "monthly_discount", "bus_transfer_discount"):
            if k in cfg["policy"] and cfg["policy"][k] is not None:
                policy[k] = float(cfg["policy"][k]) if k != "valid_days" and k != "buy_before_max_days" else int(cfg["policy"][k])
        if isinstance(cfg["policy"].get("pass_tiers"), list) and cfg["policy"]["pass_tiers"]:
            policy["pass_tiers"] = cfg["policy"]["pass_tiers"]

    raw_start_date = _parse_date(cfg.get("start_date"), date.today()) or date.today()
    eff_today = today_date or date.today()
    horizon_days = max(30, min(730, int(cfg.get("horizon_days", 365))))
    valid_days = int(policy.get("valid_days", 31))

    past_replay: Optional[Dict[str, Any]] = None
    if (eff_today - raw_start_date).days > 0:
        past_replay = _replay_past_window(cfg, policy, raw_start_date, eff_today, adopted_plan)
        start_date = eff_today
        initial_month_spend = float(past_replay["today_initial_month_spend"]) if past_replay else 0.0
        existing_pass = past_replay["today_existing_pass"] if past_replay else None
        existing_info = existing_pass or {"mode": "replayed_none"}
    else:
        start_date = raw_start_date
        initial_month_spend = max(0.0, float(cfg.get("initial_month_spend", 0.0)))
        existing_pass, existing_info = _resolve_existing_pass(cfg, policy, start_date)

    # 额外预生成 valid_days 缓冲天，用于把跨出测算截止日的最后一张次卡自然走完
    # 允许用户对任意日期（过去、今天或未来）的地铁行程手动覆盖刷卡方式
    days_full, holiday_meta = build_timeline(cfg, start_date, horizon_days + valid_days)

    all_tiers = policy["pass_tiers"]
    locked_tier_id = str(cfg.get("locked_tier_id") or "").strip()
    locked_tiers = [t for t in all_tiers if t["id"] == locked_tier_id] if locked_tier_id else all_tiers
    if not locked_tiers:
        locked_tiers = all_tiers

    # 1) 全局最优（按用户是否锁定单档决定默认主方案）
    opt_mix = _solve_dp(
        days_full,
        horizon_days,
        policy,
        locked_tiers,
        allow_mixing=True,
        existing_pass=existing_pass,
        initial_month_spend=initial_month_spend,
    )

    # 若用户锁定了单档，额外算一个不限档位的全局最优作为参照
    opt_unrestricted = None
    if locked_tier_id:
        opt_unrestricted = _solve_dp(
            days_full,
            horizon_days,
            policy,
            all_tiers,
            allow_mixing=True,
            existing_pass=existing_pass,
            initial_month_spend=initial_month_spend,
        )

    # 2) 省心最优（有卡就全刷次卡、不单趟切码，但仍优化开卡日与档位）
    opt_simple = _solve_dp(
        days_full,
        horizon_days,
        policy,
        locked_tiers,
        allow_mixing=False,
        existing_pass=existing_pass,
        initial_month_spend=initial_month_spend,
    )

    # 3) 全程纯刷交通卡
    card_only = _simulate_fixed_strategy(
        days_full,
        horizon_days,
        policy,
        "card_only",
        None,
        existing_pass=existing_pass,
        initial_month_spend=initial_month_spend,
    )

    # 4) 无缝连开（按顺延后的月均成本选最优单档）
    cont_results = []
    for t in locked_tiers:
        r = _simulate_fixed_strategy(
            days_full,
            horizon_days,
            policy,
            "continuous",
            t,
            existing_pass=existing_pass,
            initial_month_spend=initial_month_spend,
        )
        cont_results.append((r["stats"]["avg_monthly_cost"], t, r))
    cont_results.sort(key=lambda x: x[0])
    _, best_cont_tier, best_cont = cont_results[0]

    # 5) 每月1日固定开卡（按顺延后的月均成本选最优单档）
    m1_results = []
    for t in locked_tiers:
        r = _simulate_fixed_strategy(
            days_full,
            horizon_days,
            policy,
            "monthly_first",
            t,
            existing_pass=existing_pass,
            initial_month_spend=initial_month_spend,
        )
        m1_results.append((r["stats"]["avg_monthly_cost"], t, r))
    m1_results.sort(key=lambda x: x[0])
    _, best_m1_tier, best_m1 = m1_results[0]

    base_monthly = opt_mix["stats"]["avg_monthly_cost"]
    base_months_std = horizon_days / (365.0 / 12.0)

    strategies: List[Dict[str, Any]] = []

    def _pack(sid: str, name: str, subtitle: str, badge: str, res: Dict[str, Any]) -> Dict[str, Any]:
        diff_mo = round(res["stats"]["avg_monthly_cost"] - base_monthly, 2)
        diff_eq = round(diff_mo * base_months_std, 1)
        return {
            "id": sid,
            "name": name,
            "subtitle": subtitle,
            "badge": badge,
            "diff_vs_default": diff_eq,
            "diff_monthly_vs_default": diff_mo,
            **res,
        }

    if locked_tier_id:
        lock_name = locked_tiers[0]["name"]
        strategies.append(
            _pack(
                "optimal_mix",
                f"最优方案（锁定{lock_name}）",
                "仅用所选档位，动态避开长假 + 单趟最优切码",
                "默认",
                opt_mix,
            )
        )
        if opt_unrestricted is not None:
            strategies.append(
                _pack(
                    "optimal_unrestricted",
                    "不限档位全局最优",
                    "允许跨周期自由混买 35/45/60/90 次卡",
                    "参考",
                    opt_unrestricted,
                )
            )
    else:
        strategies.append(
            _pack(
                "optimal_mix",
                "全局最优方案",
                "动态避开长假选档 + 单趟精细选择次卡/交通卡",
                "最省",
                opt_mix,
            )
        )

    strategies.append(
        _pack(
            "optimal_simple",
            "省心不切码最优",
            "有卡期间全刷次卡不纠结切码，仍智能避开长假挑激活日",
            "省心",
            opt_simple,
        )
    )
    strategies.append(
        _pack(
            "continuous_best",
            f"无缝连开（{best_cont_tier['name']}）",
            "到期/用完立刻接着开，不避开春节国庆长假",
            "对比",
            best_cont,
        )
    )
    strategies.append(
        _pack(
            "monthly_first",
            f"每月1日固定开卡（{best_m1_tier['name']}）",
            "每个自然月1号机械开卡，不动态择日",
            "对比",
            best_m1,
        )
    )
    strategies.append(
        _pack(
            "card_only",
            "全程纯刷交通卡",
            "不买次卡，仅享公交换乘1元 + 自然月满90元9折",
            "基准",
            card_only,
        )
    )

    # 合并本质相同的方案：
    # 1) 完全一致的购卡计划与费用直接合并
    # 2) 「无缝连开」与「每月1日固定开卡」若总花费和买卡档位分布完全一致，也自动折叠为一张对照卡
    merged_strategies: List[Dict[str, Any]] = []
    sig_index: Dict[Any, int] = {}
    baseline_sig_index: Dict[Any, int] = {}
    for s in strategies:
        ps_sig = tuple(
            (p["tier_id"], p["activate_date"], p["end_date"], p["rides_used"])
            for p in (s.get("passes_schedule") or [])
        )
        sig = (
            round(float(s["stats"]["total_cost"]), 2),
            int(s["stats"]["pass_rides"]),
            int(s["stats"]["card_rides"]),
            ps_sig,
        )
        b_sig = (
            round(float(s["stats"]["total_cost"]), 2),
            tuple(sorted((s["stats"].get("tier_counts") or {}).items())),
        )
        if sig in sig_index:
            host = merged_strategies[sig_index[sig]]
            if s["badge"] not in host["badges"]:
                host["badges"].append(s["badge"])
            host["merged_names"].append(s["name"])
        elif s["id"] in ("continuous_best", "monthly_first") and b_sig in baseline_sig_index:
            host = merged_strategies[baseline_sig_index[b_sig]]
            if s["badge"] not in host["badges"]:
                host["badges"].append(s["badge"])
            host["merged_names"].append(s["name"])
        else:
            s["badges"] = [s["badge"]]
            s["merged_names"] = []
            idx_m = len(merged_strategies)
            sig_index[sig] = idx_m
            if s["id"] in ("continuous_best", "monthly_first"):
                baseline_sig_index[b_sig] = idx_m
            merged_strategies.append(s)
    past_cal = past_replay["past_calendar"] if past_replay else []
    for s in merged_strategies:
        if s["merged_names"]:
            s["subtitle"] = f"同时等价于：{' / '.join(s['merged_names'])}"
        if past_cal:
            s["calendar"] = [copy.deepcopy(c) for c in past_cal] + (s.get("calendar") or [])

    raw_ov = cfg.get("trip_method_overrides")
    has_any_ov = isinstance(raw_ov, dict) and any(
        isinstance(dv, dict) and any(v in ("pass", "card") for v in dv.values())
        for dv in raw_ov.values()
    )
    if has_any_ov:
        auto_cfg = dict(cfg)
        auto_cfg["trip_method_overrides"] = {}
        auto_res = solve_all_strategies(auto_cfg, today_date=eff_today, adopted_plan=adopted_plan)
        auto_by_id = {st["id"]: st.get("calendar") or [] for st in (auto_res.get("strategies") or [])}
        auto_fallback = (auto_res.get("strategies") or [{}])[0].get("calendar") or []
        for s in merged_strategies:
            ref_cal = auto_by_id.get(s["id"]) or auto_fallback
            auto_map: Dict[Tuple[str, int], str] = {}
            for rcd in ref_cal:
                rds = rcd.get("date") or ""
                for ri, rt in enumerate(rcd.get("trips") or []):
                    auto_map[(rds, int(rt.get("trip_idx", ri)))] = str(rt.get("method") or "")
            for cd in s.get("calendar") or []:
                cds = cd.get("date") or ""
                any_diff = False
                for ti, tr in enumerate(cd.get("trips") or []):
                    t_idx = int(tr.get("trip_idx", ti))
                    auto_m = auto_map.get((cds, t_idx))
                    diff = bool(tr.get("method_override")) and (auto_m is not None) and (tr.get("method") != auto_m)
                    tr["differs_from_auto"] = diff
                    if diff:
                        any_diff = True
                cd["has_override_diff"] = any_diff
    else:
        for s in merged_strategies:
            for cd in s.get("calendar") or []:
                cd["has_override_diff"] = False

    # 额外输出各单档无缝连开简表，方便用户一眼看出 35/45/60/90 各自差多少
    tier_benchmarks = [
        {
            "tier_id": t["id"],
            "tier_name": t["name"],
            "total_cost": r["stats"]["total_cost"],
            "avg_monthly_cost": r["stats"]["avg_monthly_cost"],
            "diff_vs_default": round((r["stats"]["avg_monthly_cost"] - base_monthly) * base_months_std, 1),
        }
        for _, t, r in cont_results
    ]

    return {
        "ok": True,
        "start_date": _fmt_date(start_date),
        "end_date": _fmt_date(start_date + timedelta(days=horizon_days - 1)),
        "history_start_date": past_replay["history_start_date"] if past_replay else _fmt_date(start_date),
        "today_initial_state": (
            {
                "month_spend": past_replay["today_initial_month_spend"],
                "pass": past_replay["today_existing_pass"],
            }
            if past_replay
            else None
        ),
        "horizon_days": horizon_days,
        "policy": policy,
        "holiday_meta": holiday_meta,
        "existing_pass_info": existing_info,
        "default_strategy_id": "optimal_mix",
        "strategies": merged_strategies,
        "tier_benchmarks": tier_benchmarks,
    }
