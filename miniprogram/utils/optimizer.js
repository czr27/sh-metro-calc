// 上海地铁 2026-12-01 新政（计次票 + 自然月满90元9折 + 公交换乘1元）
// 纯前端离线动态规划求解器与多方案对比引擎
const HOLIDAYS = require('./holiday_data.js');

const DEFAULT_PASS_TIERS = [
  { id: 'p35', name: '35次卡', rides: 35, price: 190 },
  { id: 'p45', name: '45次卡', rides: 45, price: 210 },
  { id: 'p60', name: '60次卡', rides: 60, price: 270 },
  { id: 'p90', name: '90次卡', rides: 90, price: 390 }
];

const DEFAULT_POLICY = {
  valid_days: 31,
  buy_before_max_days: 7,
  monthly_threshold: 90,
  monthly_discount: 0.9,
  bus_transfer_discount: 1.0,
  pass_tiers: DEFAULT_PASS_TIERS
};

function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function fmtDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const m = String(s).trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(d, delta) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
}

function diffDays(a, b) {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ua - ub) / 86400000);
}

function getWeekdayMon0(d) {
  return (d.getDay() + 6) % 7; // Mon=0..Sun=6
}

function getHolidayInfo(d) {
  const ds = fmtDate(d);
  const wd = getWeekdayMon0(d);
  const rec = HOLIDAYS[ds];
  if (rec) {
    const isOff = rec[0] === 1;
    const name = rec[1] || '';
    return {
      date: ds,
      weekday: wd,
      is_holiday: isOff,
      is_makeup_workday: !isOff && wd >= 5,
      is_legal_workday: !isOff,
      holiday_name: name,
      tag: isOff ? '休' : (wd >= 5 ? '班' : '')
    };
  }
  const isWknd = wd >= 5;
  return {
    date: ds,
    weekday: wd,
    is_holiday: false,
    is_makeup_workday: false,
    is_legal_workday: !isWknd,
    holiday_name: '',
    tag: ''
  };
}

function tripCosts(tr, mCurr, threshold, discount, transferDisc) {
  const mf = Math.max(0, Number(tr.fare) || 0);
  const td = Math.max(0, Number(transferDisc) || 0);

  // 支持异构逐段公交链（bus_before_legs / bus_after_legs / transfer_from_prev_bus）
  if (Array.isArray(tr.bus_before_legs) || Array.isArray(tr.bus_after_legs) || tr.transfer_from_prev_bus) {
    const bLegs = Array.isArray(tr.bus_before_legs) ? tr.bus_before_legs : [];
    const aLegs = Array.isArray(tr.bus_after_legs) ? tr.bus_after_legs : [];

    // 1) 公交（地铁前）：段间公交换乘在交通卡与次卡模式下均生效
    let busBeforePaid = 0, busBeforeSaved = 0;
    for (let i = 0; i < bLegs.length; i++) {
      const f = Math.max(0, Number(bLegs[i].fare) || 0);
      if (i > 0 && bLegs[i].transfer) {
        busBeforePaid += Math.max(0, f - td);
        busBeforeSaved += Math.min(td, f);
      } else {
        busBeforePaid += f;
      }
    }

    // 2) 地铁段（仅刷交通卡时可享上段公交 120 分钟换乘优惠）
    let metroBaseCard = mf;
    let transferSavedCard = busBeforeSaved;
    const hasPrevBusTr = !!tr.transfer_from_prev_bus || (bLegs.length > 0 && tr.bus_before_transfer !== false);
    if (hasPrevBusTr) {
      metroBaseCard = Math.max(0, mf - td);
      transferSavedCard += Math.min(td, mf);
    }

    let metroPaidCard, monthDiscSaved;
    if (mCurr >= threshold - 1e-6) {
      metroPaidCard = round2(metroBaseCard * discount);
      monthDiscSaved = round2(metroBaseCard - metroPaidCard);
    } else {
      metroPaidCard = round2(metroBaseCard);
      monthDiscSaved = 0;
    }
    const mNextCard = round2(Math.min(threshold, mCurr + metroPaidCard));

    // 3) 公交（地铁后）：首段公交仅在地铁刷交通卡时可享公铁换乘优惠；若地铁刷次卡则首段公交无换乘优惠
    let busAfterCard = 0, busAfterPass = 0, busAfterPassSaved = 0;
    for (let i = 0; i < aLegs.length; i++) {
      const f = Math.max(0, Number(aLegs[i].fare) || 0);
      const wantsTr = !!aLegs[i].transfer;
      if (wantsTr) {
        busAfterCard += Math.max(0, f - td);
        transferSavedCard += Math.min(td, f);
      } else {
        busAfterCard += f;
      }
      if (i > 0 && wantsTr) {
        busAfterPass += Math.max(0, f - td);
        busAfterPassSaved += Math.min(td, f);
      } else {
        busAfterPass += f;
      }
    }

    const busPaidCard = round2(busBeforePaid + busAfterCard);
    const totalCard = round2(metroPaidCard + busPaidCard);
    const busPaidPass = round2(busBeforePaid + busAfterPass);
    const passSaved = round2(busBeforeSaved + busAfterPassSaved);
    return {
      card_total: totalCard,
      card_metro: metroPaidCard,
      card_bus: busPaidCard,
      card_m_next: mNextCard,
      card_transfer_saved: round2(transferSavedCard),
      card_month_disc_saved: monthDiscSaved,
      pass_cash: busPaidPass,
      pass_bus: busPaidPass,
      pass_transfer_saved: passSaved,
      saving_if_pass: round2(totalCard - busPaidPass),
      metro_base_card: metroBaseCard
    };
  }

  const bb = Math.max(0, tr.bus_before | 0);
  const ba = Math.max(0, tr.bus_after | 0);
  const bf = Math.max(0, Number(tr.bus_fare) || 0);
  const bbTr = tr.bus_before_transfer !== false;
  const baTr = tr.bus_after_transfer !== false;

  // 1) Transit card
  let busBeforeCard = 0, metroBaseCard = mf, transferSavedCard = 0;
  if (bb >= 1 && bbTr) {
    busBeforeCard = bf + (bb - 1) * Math.max(0, bf - td);
    metroBaseCard = Math.max(0, mf - td);
    transferSavedCard = Math.min(td, mf) + (bb - 1) * Math.min(td, bf);
  } else {
    busBeforeCard = bb * bf;
  }
  let metroPaidCard, monthDiscSaved;
  if (mCurr >= threshold - 1e-6) {
    metroPaidCard = round2(metroBaseCard * discount);
    monthDiscSaved = round2(metroBaseCard - metroPaidCard);
  } else {
    metroPaidCard = round2(metroBaseCard);
    monthDiscSaved = 0;
  }
  const mNextCard = round2(Math.min(threshold, mCurr + metroPaidCard));
  let busAfterCard = 0;
  if (ba >= 1 && baTr) {
    busAfterCard = ba * Math.max(0, bf - td);
    transferSavedCard += ba * Math.min(td, bf);
  } else {
    busAfterCard = ba * bf;
  }
  const busPaidCard = round2(busBeforeCard + busAfterCard);
  const totalCard = round2(metroPaidCard + busPaidCard);

  // 2) Pass mode
  let busBeforePass = 0, busOnlyTransfer = 0;
  if (bb >= 1 && bbTr) {
    busBeforePass = bf + (bb - 1) * Math.max(0, bf - td);
    busOnlyTransfer = (bb - 1) * Math.min(td, bf);
  } else {
    busBeforePass = bb * bf;
  }
  let busAfterPass = 0;
  if (ba >= 1 && baTr) {
    busAfterPass = bf + (ba - 1) * Math.max(0, bf - td);
    busOnlyTransfer += (ba - 1) * Math.min(td, bf);
  } else {
    busAfterPass = ba * bf;
  }
  const busPaidPass = round2(busBeforePass + busAfterPass);

  return {
    card_total: totalCard,
    card_metro: metroPaidCard,
    card_bus: busPaidCard,
    card_m_next: mNextCard,
    card_transfer_saved: round2(transferSavedCard),
    card_month_disc_saved: monthDiscSaved,
    pass_cash: busPaidPass,
    pass_bus: busPaidPass,
    pass_transfer_saved: round2(busOnlyTransfer),
    saving_if_pass: round2(totalCard - busPaidPass),
    metro_base_card: metroBaseCard
  };
}

// 将用户按顺序拼装的行程链 [{ kind:'metro'|'bus', fare, transfer_from_prev, label }] 编译为精确可优化的行程
function compileChainLegs(legs, dayIdx, ds, mk, defaultLabel, transferDisc) {
  const outTrips = [];
  let standaloneBusLegs = 0;
  let standaloneBusCost = 0;
  const td = Math.max(0, Number(transferDisc != null ? transferDisc : 1));

  let pendingBuses = []; // 尚未归属到地铁段的公交
  let prevKind = '';     // 'metro' | 'bus' | ''

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (!leg) continue;
    const fare = Math.max(0, Number(leg.fare) || 0);
    const trPrev = !!leg.transfer_from_prev;
    if (leg.kind === 'bus') {
      if (outTrips.length > 0 && (prevKind === 'metro' || (prevKind === 'bus' && pendingBuses.length === 0))) {
        // 紧跟在已有地铁段之后的公交：挂到上一地铁段的 bus_after_legs（若上段地铁刷次卡则首段公交失去公铁换乘优惠）
        const lastTrip = outTrips[outTrips.length - 1];
        lastTrip.bus_after_legs.push({ fare, transfer: trPrev });
        lastTrip.bus_after = lastTrip.bus_after_legs.length;
      } else {
        pendingBuses.push({ fare, transfer: trPrev });
      }
      prevKind = 'bus';
    } else if (leg.kind === 'metro') {
      const bLegs = pendingBuses.slice();
      pendingBuses = [];
      const transferFromPrevBus = prevKind === 'bus' && trPrev;
      const trip = {
        day_idx: dayIdx,
        date: ds,
        month: mk,
        fare,
        bus_before: bLegs.length,
        bus_after: 0,
        bus_fare: bLegs.length ? bLegs[0].fare : 0,
        bus_before_transfer: transferFromPrevBus,
        bus_after_transfer: false,
        bus_before_legs: bLegs,
        bus_after_legs: [],
        transfer_from_prev_bus: transferFromPrevBus,
        source: 'one_off',
        label: leg.label || defaultLabel || '临时行程'
      };
      outTrips.push(trip);
      prevKind = 'metro';
    }
  }

  // 若整条链里完全没有地铁，纯公交段计入独立公交（仍支持公交↔公交1元换乘优惠）
  if (pendingBuses.length > 0) {
    for (let i = 0; i < pendingBuses.length; i++) {
      const f = pendingBuses[i].fare;
      standaloneBusLegs += 1;
      standaloneBusCost += (i > 0 && pendingBuses[i].transfer) ? Math.max(0, f - td) : f;
    }
    standaloneBusCost = round2(standaloneBusCost);
  }

  return { trips: outTrips, standaloneBusLegs, standaloneBusCost };
}

function makeCommuteBusLegs(tripIdx, cfg) {
  if (!cfg.bus_enabled) return [0, 0, 0, false, false];
  const bf = Math.max(0, Number(cfg.bus_fare != null ? cfg.bus_fare : 2));
  if (cfg.bus_mode === 'detailed') {
    if (tripIdx % 2 === 0) {
      return [
        Math.max(0, cfg.outbound_bus_before | 0),
        Math.max(0, cfg.outbound_bus_after | 0),
        bf,
        cfg.outbound_bus_before_transfer !== false,
        cfg.outbound_bus_after_transfer !== false
      ];
    }
    return [
      Math.max(0, cfg.return_bus_before | 0),
      Math.max(0, cfg.return_bus_after | 0),
      bf,
      cfg.return_bus_before_transfer !== false,
      cfg.return_bus_after_transfer !== false
    ];
  }
  const k = Math.max(0, cfg.bus_count_per_metro | 0);
  const coupled = cfg.bus_transfer_coupled !== false;
  if (k === 0) return [0, 0, bf, false, false];
  if (tripIdx % 2 === 0) return [1, k - 1, bf, coupled, coupled];
  return [k - 1, 1, bf, coupled, coupled];
}

function buildTimeline(cfg, startDate, horizonDays, overrideCutoffDate) {
  const baseFare = Math.max(0, Number(cfg.base_fare != null ? cfg.base_fare : 6));
  const commuteMode = cfg.commute_mode || 'legal_workday';
  const commuteTrips = Math.max(0, cfg.commute_trips_per_day != null ? (cfg.commute_trips_per_day | 0) : 2);
  const followHolidays = cfg.follow_holidays !== false;
  const includeMakeup = cfg.include_makeup_workdays !== false;
  const customWds = new Set((cfg.custom_weekdays || [0, 1, 2, 3, 4]).map(Number));
  const cycleInterval = Math.max(1, Number(cfg.commute_cycle_days || 2));
  const cycleAnchor = parseDate(cfg.commute_cycle_anchor) || startDate;

  const recurringRules = (cfg.recurring_rules || []).filter((r) => r && r.enabled !== false);
  const oneOffByDate = {};
  (cfg.one_off_events || []).forEach((ev) => {
    if (ev && ev.date) {
      if (!oneOffByDate[ev.date]) oneOffByDate[ev.date] = [];
      oneOffByDate[ev.date].push(ev);
    }
  });
  const overridesByDate = (cfg.trip_method_overrides && typeof cfg.trip_method_overrides === 'object')
    ? cfg.trip_method_overrides
    : null;

  const days = [];
  for (let idx = 0; idx < horizonDays; idx++) {
    const d = addDays(startDate, idx);
    const ds = fmtDate(d);
    const mk = ds.slice(0, 7);
    const wd = getWeekdayMon0(d);
    const hinfo = getHolidayInfo(d);

    let isCommute = false;
    if (commuteTrips > 0) {
      if (commuteMode === 'legal_workday') {
        isCommute = hinfo.is_legal_workday;
      } else if (commuteMode === 'custom_weekdays') {
        if (hinfo.is_holiday && followHolidays) isCommute = false;
        else if (hinfo.is_makeup_workday && followHolidays && includeMakeup) isCommute = true;
        else isCommute = customWds.has(wd);
      } else if (commuteMode === 'every_n_days') {
        const delta = diffDays(d, cycleAnchor);
        if (delta >= 0 && delta % cycleInterval === 0) {
          if (!(followHolidays && hinfo.is_holiday)) isCommute = true;
        }
      }
    }

    const evs = oneOffByDate[ds] || [];
    const skipCommute = evs.some((e) => e.action === 'skip_commute');
    const replaceEvs = evs.filter((e) => e.action === 'replace_day');
    const addEvs = evs.filter((e) => e.action === 'add_trips');
    const chainEvs = evs.filter((e) => e.action === 'add_chain');
    let extraStandaloneBusLegs = 0;
    let extraStandaloneBusCost = 0;

    const trips = [];
    const notes = [];

    if (replaceEvs.length) {
      replaceEvs.forEach((e) => {
        const cnt = Math.max(0, Number(e.trips || 0));
        const ef = Math.max(0, Number(e.fare != null ? e.fare : baseFare));
        const ebf = Math.max(0, Number(e.bus_fare != null ? e.bus_fare : (cfg.bus_fare != null ? cfg.bus_fare : 2)));
        const bc = Math.max(0, Number(e.bus_count || 0));
        const coupled = e.bus_transfer_coupled !== undefined ? !!e.bus_transfer_coupled : (cfg.bus_transfer_coupled !== false);
        const lbl = e.label || '自定义当日';
        notes.push(lbl);
        for (let k = 0; k < cnt; k++) {
          const bb = bc >= 1 && k % 2 === 0 ? 1 : (bc >= 2 ? bc - 1 : 0);
          const ba = bc >= 1 && k % 2 === 0 ? bc - 1 : (bc >= 1 ? 1 : 0);
          trips.push({
            day_idx: idx, date: ds, month: mk, fare: ef,
            bus_before: bb, bus_after: ba, bus_fare: ebf,
            bus_before_transfer: coupled, bus_after_transfer: coupled,
            source: 'one_off', label: lbl
          });
        }
      });
    } else {
      if (isCommute && !skipCommute) {
        for (let k = 0; k < commuteTrips; k++) {
          const [bb, ba, bf, bbTr, baTr] = makeCommuteBusLegs(k, cfg);
          trips.push({
            day_idx: idx, date: ds, month: mk, fare: baseFare,
            bus_before: bb, bus_after: ba, bus_fare: bf,
            bus_before_transfer: bbTr, bus_after_transfer: baTr,
            source: 'commute', label: k === 0 ? '去程' : (k === 1 ? '回程' : `通勤${k + 1}`)
          });
        }
      } else if (isCommute && skipCommute) {
        evs.forEach((e) => { if (e.action === 'skip_commute') notes.push(e.label || '请假/不出门'); });
      }

      recurringRules.forEach((r) => {
        if (r.start_date && ds < r.start_date) return;
        if (r.end_date && ds > r.end_date) return;
        if (Array.isArray(r.excluded_dates) && r.excluded_dates.indexOf(ds) >= 0) return;
        if (r.follow_holidays && hinfo.is_holiday) return;
        let matched = false;
        if ((r.kind || 'weekdays') === 'weekdays') {
          matched = (r.weekdays || []).map(Number).indexOf(wd) >= 0;
        } else {
          const rInt = Math.max(1, Number(r.interval_days || 7));
          const rAnc = parseDate(r.anchor_date || r.start_date) || startDate;
          const delta = diffDays(d, rAnc);
          matched = delta >= 0 && delta % rInt === 0;
        }
        if (matched) {
          const rname = r.name || '周期行程';
          notes.push(rname);
          if (Array.isArray(r.legs) && r.legs.length) {
            const compiled = compileChainLegs(r.legs, idx, ds, mk, rname, cfg.transfer_discount != null ? cfg.transfer_discount : 1);
            compiled.trips.forEach((t) => {
              t.source = 'recurring';
              t.rule_id = r.id || '';
              trips.push(t);
            });
            extraStandaloneBusLegs += compiled.standaloneBusLegs;
            extraStandaloneBusCost = round2(extraStandaloneBusCost + compiled.standaloneBusCost);
          } else {
            const rcnt = Math.max(0, Number(r.trips || 2));
            const rf = Math.max(0, Number(r.fare != null ? r.fare : baseFare));
            const rbf = Math.max(0, Number(r.bus_fare != null ? r.bus_fare : (cfg.bus_fare != null ? cfg.bus_fare : 2)));
            const bc = Math.max(0, Number(r.bus_count || 0));
            const rCoupled = r.bus_transfer_coupled !== undefined ? !!r.bus_transfer_coupled : (cfg.bus_transfer_coupled !== false);
            for (let k = 0; k < rcnt; k++) {
              const bb = bc >= 1 && k % 2 === 0 ? 1 : (bc >= 2 ? bc - 1 : 0);
              const ba = bc >= 1 && k % 2 === 0 ? bc - 1 : (bc >= 1 ? 1 : 0);
              trips.push({
                day_idx: idx, date: ds, month: mk, fare: rf,
                bus_before: bb, bus_after: ba, bus_fare: rbf,
                bus_before_transfer: rCoupled, bus_after_transfer: rCoupled,
                source: 'recurring', rule_id: r.id || '', label: rname
              });
            }
          }
        }
      });

      addEvs.forEach((e) => {
        const cnt = Math.max(0, Number(e.trips || 1));
        const ef = Math.max(0, Number(e.fare != null ? e.fare : baseFare));
        const ebf = Math.max(0, Number(e.bus_fare != null ? e.bus_fare : (cfg.bus_fare != null ? cfg.bus_fare : 2)));
        const bc = Math.max(0, Number(e.bus_count || 0));
        const eCoupled = e.bus_transfer_coupled !== undefined ? !!e.bus_transfer_coupled : (cfg.bus_transfer_coupled !== false);
        const lbl = e.label || '临时出行';
        notes.push(lbl);
        for (let k = 0; k < cnt; k++) {
          const bb = bc >= 1 && k % 2 === 0 ? 1 : (bc >= 2 ? bc - 1 : 0);
          const ba = bc >= 1 && k % 2 === 0 ? bc - 1 : (bc >= 1 ? 1 : 0);
          trips.push({
            day_idx: idx, date: ds, month: mk, fare: ef,
            bus_before: bb, bus_after: ba, bus_fare: ebf,
            bus_before_transfer: eCoupled, bus_after_transfer: eCoupled,
            source: 'one_off', rule_id: e.id || '', label: lbl
          });
        }
      });

      chainEvs.forEach((e) => {
        const legs = Array.isArray(e.legs) ? e.legs : [];
        if (!legs.length) return;
        const lbl = e.label || '临时行程';
        notes.push(lbl);
        const compiled = compileChainLegs(legs, idx, ds, mk, lbl, cfg.transfer_discount != null ? cfg.transfer_discount : 1);
        compiled.trips.forEach((t) => {
          t.rule_id = e.id || '';
          trips.push(t);
        });
        extraStandaloneBusLegs += compiled.standaloneBusLegs;
        extraStandaloneBusCost = round2(extraStandaloneBusCost + compiled.standaloneBusCost);
      });
    }

    if (overridesByDate && (!overrideCutoffDate || ds <= overrideCutoffDate)) {
      const dayOv = overridesByDate[ds];
      if (dayOv && typeof dayOv === 'object') {
        for (let ti = 0; ti < trips.length; ti++) {
          const ov = dayOv[String(ti)];
          if (ov === 'pass' || ov === 'card') {
            trips[ti].method_override = ov;
          }
        }
      }
    }

    let sbLegs = extraStandaloneBusLegs, sbCost = extraStandaloneBusCost;
    if (cfg.bus_enabled && isCommute && !skipCommute && !replaceEvs.length) {
      const commSb = Math.max(0, Number(cfg.standalone_bus_per_day || 0) | 0);
      sbLegs += commSb;
      sbCost = round2(sbCost + commSb * Math.max(0, Number(cfg.bus_fare != null ? cfg.bus_fare : 2)));
    }
    days.push({
      idx, date: ds, month: mk, day_of_month: d.getDate(), weekday: wd,
      holiday: hinfo, notes, trips,
      standalone_bus_legs: sbLegs, standalone_bus_cost: sbCost
    });
  }
  return days;
}

function precomputeDayTrips(days, threshold, discount, transferDisc) {
  return days.map((day) => day.trips.map((tr) => {
    const c0 = tripCosts(tr, 0, threshold, discount, transferDisc);
    const c1 = tripCosts(tr, threshold, threshold, discount, transferDisc);
    const fcode = tr.method_override === 'pass' ? 1 : (tr.method_override === 'card' ? -1 : 0);
    return [c0.card_total, c0.card_metro, c1.card_total, c1.card_metro, c0.pass_cash, c0.saving_if_pass, fcode];
  }));
}

function fastSimWindow(dayMonths, preTrips, a, b, passSet, mIn, threshold) {
  let m = mIn;
  let total = 0;
  let li = 0;
  let prevM = dayMonths[a];
  const thEps = threshold - 1e-6;
  for (let di = a; di <= b; di++) {
    const dm = dayMonths[di];
    if (dm !== prevM) { m = 0; prevM = dm; }
    const arr = preTrips[di];
    for (let j = 0; j < arr.length; j++) {
      const t = arr[j];
      if (passSet.has(li)) {
        total += t[4];
      } else if (m >= thEps) {
        total += t[2];
        m = threshold;
      } else {
        total += t[0];
        m += t[1];
        if (m > threshold) m = threshold;
      }
      li++;
    }
  }
  return [round2(total), round2(m)];
}

function candidateEndDays(days, a, maxEnd, ridesCap, allowMixing) {
  const ends = new Set([maxEnd]);
  if (ridesCap <= 0) return [maxEnd];
  let cum = 0;
  let firstEx = -1;
  for (let di = a; di <= maxEnd; di++) {
    let elig = 0;
    const arr = days[di].trips;
    for (let j = 0; j < arr.length; j++) {
      if (arr[j].method_override !== 'card') elig += 1;
    }
    cum += elig;
    if (cum >= ridesCap) { firstEx = di; break; }
  }
  if (firstEx >= 0 && firstEx < maxEnd) {
    ends.add(firstEx);
    if (allowMixing) {
      [1, 2, 4, 7].forEach((ex) => {
        if (firstEx + ex < maxEnd) ends.add(firstEx + ex);
      });
    }
  }
  return Array.from(ends).sort((x, y) => x - y);
}

function prunePareto(mapObj) {
  const keys = Object.keys(mapObj).map(Number);
  if (keys.length <= 2) return mapObj;
  keys.sort((a, b) => b - a);
  const out = {};
  let minCost = 1e18;
  for (let i = 0; i < keys.length; i++) {
    const mk = keys[i];
    const val = mapObj[mk];
    if (val[0] < minCost - 1e-6) {
      out[mk] = val;
      minCost = val[0];
    }
  }
  return out;
}

function simulateDetailedWindow(days, a, b, passSet, mIn, threshold, discount, transferDisc) {
  let m = mIn;
  let totalCash = 0;
  let li = 0;
  const details = [];
  let prevM = a <= b ? days[a].month : '';
  for (let di = a; di <= b; di++) {
    const day = days[di];
    if (day.month !== prevM) { m = 0; prevM = day.month; }
    for (let j = 0; j < day.trips.length; j++) {
      const tr = day.trips[j];
      const tc = tripCosts(tr, m, threshold, discount, transferDisc);
      let busRaw = round2((tr.bus_before + tr.bus_after) * (tr.bus_fare || 0));
      if (Array.isArray(tr.bus_before_legs) || Array.isArray(tr.bus_after_legs)) {
        let sum = 0;
        (tr.bus_before_legs || []).forEach((x) => { sum += Math.max(0, Number(x.fare) || 0); });
        (tr.bus_after_legs || []).forEach((x) => { sum += Math.max(0, Number(x.fare) || 0); });
        busRaw = round2(sum);
      }
      const usePass = passSet.has(li);
      const ov = tr.method_override || null;
      const overrideUnmet = ov === 'pass' && !usePass;
      if (usePass) {
        totalCash += tc.pass_cash;
        details.push({
          day_idx: di, trip_idx: j, date: day.date, method: 'pass',
          method_override: ov, override_unmet: false, fare: tr.fare,
          bus_before: tr.bus_before, bus_after: tr.bus_after, bus_fare: tr.bus_fare, bus_raw: busRaw,
          cash: tc.pass_cash, metro_cash: 0, bus_cash: tc.pass_bus,
          transfer_saved: tc.pass_transfer_saved, month_disc_saved: 0,
          m_after: m, source: tr.source, label: tr.label
        });
      } else {
        totalCash += tc.card_total;
        m = tc.card_m_next;
        details.push({
          day_idx: di, trip_idx: j, date: day.date, method: 'card',
          method_override: ov, override_unmet: overrideUnmet, fare: tr.fare,
          bus_before: tr.bus_before, bus_after: tr.bus_after, bus_fare: tr.bus_fare, bus_raw: busRaw,
          cash: tc.card_total, metro_cash: tc.card_metro, bus_cash: tc.card_bus,
          transfer_saved: tc.card_transfer_saved, month_disc_saved: tc.card_month_disc_saved,
          m_after: m, source: tr.source, label: tr.label
        });
      }
      li++;
    }
  }
  return { cash: round2(totalCash), mOut: round2(m), details };
}

function getBestPassSet(dayMonths, preTrips, a, b, ridesCap, mIn, threshold, allowMixing) {
  let totalTr = 0;
  for (let di = a; di <= b; di++) totalTr += preTrips[di].length;
  if (!totalTr || ridesCap <= 0) return new Set();

  const forcedPass = [];
  const autoList = [];
  let li = 0;
  for (let di = a; di <= b; di++) {
    const arr = preTrips[di];
    for (let j = 0; j < arr.length; j++) {
      const fcode = arr[j][6] || 0;
      if (fcode === 1) forcedPass.push(li);
      else if (fcode === 0) autoList.push([arr[j][5], arr[j][1], li]);
      li++;
    }
  }

  const basePass = forcedPass.slice(0, ridesCap);
  const remCap = Math.max(0, ridesCap - basePass.length);
  if (!allowMixing) {
    const s = new Set(basePass);
    const u = Math.min(remCap, autoList.length);
    for (let i = 0; i < u; i++) s.add(autoList[i][2]);
    return s;
  }

  const scored = autoList.filter((x) => x[0] > 0);
  scored.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (x[2] - y[2]));
  const kMax = Math.min(remCap, scored.length);
  const makeSet = (cnt) => {
    const s = new Set(basePass);
    for (let i = 0; i < cnt; i++) s.add(scored[i][2]);
    return s;
  };
  const cands = [makeSet(kMax)];
  if (kMax > 0 && kMax === scored.length) {
    [1, 2, 3].forEach((drop) => {
      if (kMax - drop >= 0) cands.push(makeSet(kMax - drop));
    });
  }
  let bestC = 1e18, bestM = -1, bestSet = cands[0];
  for (let i = 0; i < cands.length; i++) {
    const [c, mo] = fastSimWindow(dayMonths, preTrips, a, b, cands[i], mIn, threshold);
    if (c < bestC - 1e-6 || (Math.abs(c - bestC) <= 1e-6 && mo > bestM)) {
      bestC = c; bestM = mo; bestSet = cands[i];
    }
  }
  return bestSet;
}

function extendFinalPassActions(daysFull, horizonN, validDays, actions) {
  if (!actions || !actions.length) return { days: daysFull.slice(0, horizonN), actions };
  const last = actions[actions.length - 1];
  const [kind, a, b, prevM, obj, used, cash] = last;
  if ((kind !== 'buy_pass' && kind !== 'existing_pass') || b < horizonN - 1) {
    return { days: daysFull.slice(0, horizonN), actions };
  }
  const ridesCap = kind === 'existing_pass' ? (obj.remaining_rides || 0) : (obj.rides || 0);
  const natEndIdx = kind === 'existing_pass' ? (obj.end_idx || b) : (a + validDays - 1);
  const extMax = Math.min(daysFull.length - 1, natEndIdx);
  if (extMax <= b) return { days: daysFull.slice(0, horizonN), actions };

  let cum = 0;
  let newB = extMax;
  for (let di = a; di <= extMax; di++) {
    let elig = 0;
    const arr = daysFull[di].trips;
    for (let j = 0; j < arr.length; j++) {
      if (arr[j].method_override !== 'card') elig += 1;
    }
    cum += elig;
    if (ridesCap > 0 && cum >= ridesCap) { newB = di; break; }
  }
  if (newB <= b) return { days: daysFull.slice(0, horizonN), actions };
  const newActions = actions.slice(0, -1).concat([[kind, a, newB, prevM, obj, used, cash]]);
  return { days: daysFull.slice(0, newB + 1), actions: newActions };
}

function materializeResult(days, policy, actions, allowMixing, initialMonthSpend, baseHorizonDays) {
  const n = days.length;
  const validDays = policy.valid_days || 31;
  const buyBeforeMax = policy.buy_before_max_days || 7;
  const threshold = Number(policy.monthly_threshold || 90);
  const discount = Number(policy.monthly_discount || 0.9);
  const transferDisc = Number(policy.bus_transfer_discount || 1);
  const dayMonths = days.map((d) => d.month);
  const preTrips = precomputeDayTrips(days, threshold, discount, transferDisc);

  const calendar = days.map((d) => ({
    idx: d.idx, date: d.date, month: d.month, weekday: d.weekday,
    holiday_tag: d.holiday.tag, holiday_name: d.holiday.holiday_name,
    is_holiday: d.holiday.is_holiday, is_makeup_workday: d.holiday.is_makeup_workday,
    notes: d.notes, trips: [], day_mode: 'none',
    pass_rides: 0, card_rides: 0, bus_legs: 0,
    cash_cost: 0, metro_cash: 0, bus_cash: 0, pass_purchase_cost: 0,
    pass_events: [], active_pass_id: null, active_pass_name: '', pass_remaining_after: null,
    has_manual_override: false
  }));

  const passesSchedule = [];
  let totalPassCost = 0, totalMetroCardCash = 0, totalBusCash = 0;
  let totalPassRides = 0, totalCardRides = 0, totalBusLegs = 0;
  let totalTransferSaved = 0, totalMonthDiscSaved = 0;

  let mRun = Math.min(threshold, Math.max(0, Number(initialMonthSpend || 0)));
  let prevMonth = n > 0 ? days[0].month : '';
  let passSeq = 0;

  for (let ai = 0; ai < actions.length; ai++) {
    const [kind, a, b, , obj] = actions[ai];
    if (a > 0 && days[a].month !== prevMonth) mRun = 0;

    if (kind === 'card_day') {
      const sim = simulateDetailedWindow(days, a, b, new Set(), mRun, threshold, discount, transferDisc);
      mRun = sim.mOut;
      prevMonth = days[b].month;
      sim.details.forEach((dItem) => {
        const cd = calendar[dItem.day_idx];
        cd.trips.push(dItem);
        cd.card_rides += 1;
        cd.bus_legs += dItem.bus_before + dItem.bus_after;
        cd.cash_cost = round2(cd.cash_cost + dItem.cash);
        cd.metro_cash = round2(cd.metro_cash + dItem.metro_cash);
        cd.bus_cash = round2(cd.bus_cash + dItem.bus_cash);
        totalMetroCardCash += dItem.metro_cash;
        totalBusCash += dItem.bus_cash;
        totalCardRides += 1;
        totalBusLegs += dItem.bus_before + dItem.bus_after;
        totalTransferSaved += dItem.transfer_saved;
        totalMonthDiscSaved += dItem.month_disc_saved;
      });
    } else {
      const isExisting = kind === 'existing_pass';
      passSeq += 1;
      const ridesCap = isExisting ? obj.remaining_rides : obj.rides;
      const price = isExisting ? 0 : Number(obj.price);
      const tierName = obj.name || (isExisting ? '已有次卡' : '次卡');
      const tierId = obj.id || (isExisting ? 'existing' : '');

      const pset = getBestPassSet(dayMonths, preTrips, a, b, ridesCap, mRun, threshold, allowMixing);
      const sim = simulateDetailedWindow(days, a, b, pset, mRun, threshold, discount, transferDisc);
      const used = pset.size;
      mRun = sim.mOut;
      prevMonth = days[b].month;
      totalPassCost += price;

      const actD = parseDate(days[a].date);
      const natExpStr = isExisting ? (obj.expiry_date || days[b].date) : fmtDate(addDays(actD, validDays - 1));
      const buyEarliestStr = isExisting ? '' : fmtDate(addDays(actD, -buyBeforeMax));
      const actualEndStr = days[b].date;
      const exhaustedEarly = used >= ridesCap && actualEndStr < natExpStr;

      if (!isExisting) {
        calendar[a].pass_purchase_cost = round2(calendar[a].pass_purchase_cost + price);
        calendar[a].pass_events.push({
          type: 'activate', seq: passSeq, tier_id: tierId, tier_name: tierName,
          price, rides: ridesCap, buy_earliest: buyEarliestStr,
          buy_latest: days[a].date, expiry_date: natExpStr
        });
      } else {
        calendar[a].pass_events.push({
          type: 'existing', seq: passSeq, tier_id: tierId, tier_name: tierName,
          rides: ridesCap, expiry_date: natExpStr
        });
      }
      calendar[b].pass_events.push({
        type: exhaustedEarly ? 'exhaust' : 'expire',
        seq: passSeq, tier_name: tierName, used, rides: ridesCap, natural_expiry: natExpStr
      });

      const detByDay = {};
      sim.details.forEach((dItem) => {
        if (!detByDay[dItem.day_idx]) detByDay[dItem.day_idx] = [];
        detByDay[dItem.day_idx].push(dItem);
      });

      let rem = ridesCap;
      for (let di = a; di <= b; di++) {
        const cd = calendar[di];
        cd.active_pass_id = passSeq;
        cd.active_pass_name = tierName;
        (detByDay[di] || []).forEach((dItem) => {
          cd.trips.push(dItem);
          if (dItem.method === 'pass') {
            cd.pass_rides += 1; rem -= 1; totalPassRides += 1;
          } else {
            cd.card_rides += 1; totalCardRides += 1;
          }
          cd.bus_legs += dItem.bus_before + dItem.bus_after;
          cd.cash_cost = round2(cd.cash_cost + dItem.cash);
          cd.metro_cash = round2(cd.metro_cash + dItem.metro_cash);
          cd.bus_cash = round2(cd.bus_cash + dItem.bus_cash);
          totalMetroCardCash += dItem.metro_cash;
          totalBusCash += dItem.bus_cash;
          totalBusLegs += dItem.bus_before + dItem.bus_after;
          totalTransferSaved += dItem.transfer_saved;
          totalMonthDiscSaved += dItem.month_disc_saved;
        });
        cd.pass_remaining_after = rem;
      }

      passesSchedule.push({
        seq: passSeq, is_existing: isExisting, tier_id: tierId, tier_name: tierName,
        price, rides_total: ridesCap, rides_used: used, rides_wasted: Math.max(0, ridesCap - used),
        effective_unit_price: (!isExisting && used > 0) ? round2(price / used) : 0,
        buy_earliest: buyEarliestStr, activate_date: days[a].date,
        end_date: actualEndStr, natural_expiry: natExpStr, exhausted_early: exhaustedEarly
      });
    }
  }

  const monthlyMap = {};
  const monthlyList = [];
  calendar.forEach((cd, idxD) => {
    const sbLegs = days[idxD].standalone_bus_legs || 0;
    const sbCost = days[idxD].standalone_bus_cost || 0;
    if (sbLegs > 0) {
      cd.bus_legs += sbLegs;
      cd.bus_cash = round2(cd.bus_cash + sbCost);
      cd.cash_cost = round2(cd.cash_cost + sbCost);
      totalBusLegs += sbLegs;
      totalBusCash += sbCost;
    }
    if (cd.pass_rides > 0 && cd.card_rides > 0) cd.day_mode = 'mixed';
    else if (cd.pass_rides > 0) cd.day_mode = 'pass';
    else if (cd.card_rides > 0) cd.day_mode = 'card';
    else cd.day_mode = 'none';
    cd.has_manual_override = cd.trips.some((t) => !!t.method_override);

    let mm = monthlyMap[cd.month];
    if (!mm) {
      mm = {
        month: cd.month, days_count: 0, travel_days: 0,
        pass_rides: 0, card_rides: 0, bus_legs: 0,
        pass_cost: 0, metro_cash: 0, bus_cash: 0, total_cost: 0
      };
      monthlyMap[cd.month] = mm;
      monthlyList.push(mm);
    }
    mm.days_count += 1;
    if (cd.pass_rides + cd.card_rides > 0) mm.travel_days += 1;
    mm.pass_rides += cd.pass_rides;
    mm.card_rides += cd.card_rides;
    mm.bus_legs += cd.bus_legs;
    mm.pass_cost = round2(mm.pass_cost + cd.pass_purchase_cost);
    mm.metro_cash = round2(mm.metro_cash + cd.metro_cash);
    mm.bus_cash = round2(mm.bus_cash + cd.bus_cash);
    mm.total_cost = round2(mm.pass_cost + mm.metro_cash + mm.bus_cash);
  });

  const totalCost = round2(totalPassCost + totalMetroCardCash + totalBusCash);
  const baseH = baseHorizonDays || n;
  const monthsEquiv = Math.max(0.1, n / (365 / 12));
  const totalMetroRides = totalPassRides + totalCardRides;
  const tierCounts = {};
  passesSchedule.forEach((ps) => {
    if (!ps.is_existing) tierCounts[ps.tier_name] = (tierCounts[ps.tier_name] || 0) + 1;
  });

  return {
    stats: {
      horizon_days: n,
      base_horizon_days: baseH,
      extended_days: Math.max(0, n - baseH),
      end_date: days.length ? days[days.length - 1].date : '',
      months_equiv: round2(monthsEquiv),
      total_cost: totalCost,
      avg_monthly_cost: round2(totalCost / monthsEquiv),
      pass_purchase_cost: round2(totalPassCost),
      metro_card_cost: round2(totalMetroCardCash),
      bus_cost: round2(totalBusCash),
      total_metro_rides: totalMetroRides,
      pass_rides: totalPassRides,
      card_rides: totalCardRides,
      bus_legs: totalBusLegs,
      passes_bought: Object.values(tierCounts).reduce((a, b) => a + b, 0),
      tier_counts: tierCounts,
      transfer_saved: round2(totalTransferSaved),
      month_disc_saved: round2(totalMonthDiscSaved),
      avg_per_metro_ride: totalMetroRides > 0 ? round2((totalPassCost + totalMetroCardCash) / totalMetroRides) : 0
    },
    passes_schedule: passesSchedule,
    monthly_summary: monthlyList,
    calendar
  };
}

function solveDP(daysFull, horizonN, policy, allowedTiers, allowMixing, existingPass, initialMonthSpend) {
  const days = daysFull.slice(0, horizonN);
  const n = days.length;
  const validDays = policy.valid_days || 31;
  const threshold = Number(policy.monthly_threshold || 90);
  const discount = Number(policy.monthly_discount || 0.9);
  const transferDisc = Number(policy.bus_transfer_discount || 1);
  const dayMonths = days.map((d) => d.month);
  const preTrips = precomputeDayTrips(days, threshold, discount, transferDisc);

  const candCache = {};
  const evalCache = {};
  const emptySet = new Set();

  function getWindowEval(a, b, ridesCap, mInt) {
    const ck = `${a}_${b}_${ridesCap}_${mInt}`;
    if (evalCache[ck]) return evalCache[ck];

    const pk = `${a}_${b}_${ridesCap}`;
    let cands = candCache[pk];
    if (!cands) {
      const forcedPass = [];
      const autoList = [];
      let li = 0;
      for (let di = a; di <= b; di++) {
        const arr = preTrips[di];
        for (let j = 0; j < arr.length; j++) {
          const fcode = arr[j][6] || 0;
          if (fcode === 1) forcedPass.push(li);
          else if (fcode === 0) autoList.push([arr[j][5], arr[j][1], li]);
          li++;
        }
      }
      const basePass = forcedPass.slice(0, ridesCap);
      const remCap = Math.max(0, ridesCap - basePass.length);
      if (!allowMixing) {
        const s = new Set(basePass);
        const u = Math.min(remCap, autoList.length);
        for (let i = 0; i < u; i++) s.add(autoList[i][2]);
        cands = [[s, s.size]];
      } else {
        const scored = autoList.filter((x) => x[0] > 0);
        scored.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (x[2] - y[2]));
        const kMax = Math.min(remCap, scored.length);
        const makeSet = (cnt) => {
          const s = new Set(basePass);
          for (let i = 0; i < cnt; i++) s.add(scored[i][2]);
          return s;
        };
        const fullSet = makeSet(kMax);
        cands = [[fullSet, fullSet.size]];
        if (kMax > 0 && kMax === scored.length) {
          [1, 2, 3].forEach((drop) => {
            if (kMax - drop >= 0) {
              const ds = makeSet(kMax - drop);
              cands.push([ds, ds.size]);
            }
          });
        }
      }
      candCache[pk] = cands;
    }

    let bestC = 1e18, bestM = 0, bestU = 0;
    for (let i = 0; i < cands.length; i++) {
      const [c, mo] = fastSimWindow(dayMonths, preTrips, a, b, cands[i][0], mInt, threshold);
      if (c < bestC - 1e-6 || (Math.abs(c - bestC) <= 1e-6 && mo > bestM)) {
        bestC = c; bestM = mo; bestU = cands[i][1];
      }
    }
    const res = [bestC, bestM, bestU];
    evalCache[ck] = res;
    return res;
  }

  const m0 = Math.round(Math.min(threshold, Math.max(0, Number(initialMonthSpend || 0))));
  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) dp[i] = {};

  function relax(tNext, mRaw, totalCost, bp) {
    let mKey;
    if (tNext < n && tNext > 0 && dayMonths[tNext] !== dayMonths[tNext - 1]) mKey = 0;
    else mKey = Math.round(Math.min(threshold, Math.max(0, mRaw)));
    const cur = dp[tNext][mKey];
    if (!cur || totalCost < cur[0] - 1e-6) {
      dp[tNext][mKey] = [round2(totalCost), bp];
    }
  }

  if (existingPass && existingPass.end_idx >= 0 && existingPass.remaining_rides > 0) {
    const exEndMax = Math.min(n - 1, existingPass.end_idx);
    const exRides = existingPass.remaining_rides;
    const ends = candidateEndDays(days, 0, exEndMax, exRides, allowMixing);
    ends.forEach((e) => {
      const [cash, mOut, used] = getWindowEval(0, e, exRides, m0);
      if (e < exEndMax && used < exRides) return;
      relax(e + 1, mOut, cash, ['existing_pass', 0, e, m0, existingPass, used, cash]);
    });
    let any = false;
    for (let t = 1; t <= n; t++) { if (Object.keys(dp[t]).length) { any = true; break; } }
    if (!any) dp[0][m0] = [0, null];
  } else {
    dp[0][m0] = [0, null];
  }

  for (let t = 0; t < n; t++) {
    const keys0 = Object.keys(dp[t]);
    if (!keys0.length) continue;
    dp[t] = prunePareto(dp[t]);
    const hasTripsToday = preTrips[t].length > 0;
    const mKeys = Object.keys(dp[t]).map(Number);

    for (let mi = 0; mi < mKeys.length; mi++) {
      const mInt = mKeys[mi];
      const baseCost = dp[t][mInt][0];

      const [dayCash, mAfter] = fastSimWindow(dayMonths, preTrips, t, t, emptySet, mInt, threshold);
      relax(t + 1, mAfter, baseCost + dayCash, ['card_day', t, t, mInt, null, 0, dayCash]);

      if (!hasTripsToday || !allowedTiers.length) continue;
      const maxEnd = Math.min(n - 1, t + validDays - 1);
      for (let ti = 0; ti < allowedTiers.length; ti++) {
        const tier = allowedTiers[ti];
        const ends = candidateEndDays(days, t, maxEnd, tier.rides, allowMixing);
        for (let ei = 0; ei < ends.length; ei++) {
          const e = ends[ei];
          const [winCash, mOut, used] = getWindowEval(t, e, tier.rides, mInt);
          if (e < maxEnd && used < tier.rides) continue;
          if (used === 0) continue;
          relax(e + 1, mOut, baseCost + tier.price + winCash, ['buy_pass', t, e, mInt, tier, used, winCash]);
        }
      }
    }
  }

  const endKeys = Object.keys(dp[n]).map(Number);
  let bestM = endKeys[0];
  for (let i = 1; i < endKeys.length; i++) {
    if (dp[n][endKeys[i]][0] < dp[n][bestM][0]) bestM = endKeys[i];
  }
  const actions = [];
  let curT = n, curM = bestM;
  while (curT > 0) {
    const bp = dp[curT][curM][1];
    if (!bp) break;
    actions.push(bp);
    curT = bp[1];
    curM = bp[3];
  }
  actions.reverse();
  const ext = extendFinalPassActions(daysFull, horizonN, validDays, actions);
  return materializeResult(ext.days, policy, ext.actions, allowMixing, initialMonthSpend, horizonN);
}

function simulateFixedStrategy(daysFull, horizonN, policy, mode, tier, existingPass, initialMonthSpend) {
  const days = daysFull.slice(0, horizonN);
  const n = days.length;
  const validDays = policy.valid_days || 31;
  const threshold = Number(policy.monthly_threshold || 90);
  const discount = Number(policy.monthly_discount || 0.9);
  const transferDisc = Number(policy.bus_transfer_discount || 1);
  const dayMonths = days.map((d) => d.month);
  const preTrips = precomputeDayTrips(days, threshold, discount, transferDisc);
  const emptySet = new Set();

  const actions = [];
  let t = 0;
  let mCurr = Math.min(threshold, Math.max(0, Number(initialMonthSpend || 0)));

  if (existingPass && existingPass.end_idx >= 0 && existingPass.remaining_rides > 0) {
    const exEndMax = Math.min(n - 1, existingPass.end_idx);
    const exRides = existingPass.remaining_rides;
    let cum = 0, e = exEndMax;
    for (let di = 0; di <= exEndMax; di++) {
      let elig = 0;
      const arr = days[di].trips;
      for (let j = 0; j < arr.length; j++) {
        if (arr[j].method_override !== 'card') elig += 1;
      }
      cum += elig;
      if (cum >= exRides) { e = di; break; }
    }
    const pset = getBestPassSet(dayMonths, preTrips, 0, e, exRides, mCurr, threshold, false);
    const [cash, mOut] = fastSimWindow(dayMonths, preTrips, 0, e, pset, mCurr, threshold);
    actions.push(['existing_pass', 0, e, Math.round(mCurr), existingPass, pset.size, cash]);
    t = e + 1;
    mCurr = (t < n && dayMonths[t] !== dayMonths[e]) ? 0 : mOut;
  }

  const boughtMonths = new Set();
  while (t < n) {
    if (t > 0 && dayMonths[t] !== dayMonths[t - 1]) mCurr = 0;
    let shouldBuy = false;
    if (mode === 'continuous' && tier && preTrips[t].length > 0) shouldBuy = true;
    else if (mode === 'monthly_first' && tier && !boughtMonths.has(dayMonths[t])) {
      shouldBuy = true;
      boughtMonths.add(dayMonths[t]);
    }
    if (shouldBuy) {
      const maxEnd = Math.min(n - 1, t + validDays - 1);
      let e = maxEnd;
      if (mode === 'continuous') {
        let cum = 0;
        for (let di = t; di <= maxEnd; di++) {
          let elig = 0;
          const arr = days[di].trips;
          for (let j = 0; j < arr.length; j++) {
            if (arr[j].method_override !== 'card') elig += 1;
          }
          cum += elig;
          if (cum >= tier.rides) { e = di; break; }
        }
      }
      const pset = getBestPassSet(dayMonths, preTrips, t, e, tier.rides, mCurr, threshold, false);
      const [cash, mOut] = fastSimWindow(dayMonths, preTrips, t, e, pset, mCurr, threshold);
      actions.push(['buy_pass', t, e, Math.round(mCurr), tier, pset.size, cash]);
      t = e + 1;
      mCurr = mOut;
    } else {
      const [dayCash, mOut] = fastSimWindow(dayMonths, preTrips, t, t, emptySet, mCurr, threshold);
      actions.push(['card_day', t, t, Math.round(mCurr), null, 0, dayCash]);
      t += 1;
      mCurr = mOut;
    }
  }
  const ext = extendFinalPassActions(daysFull, horizonN, validDays, actions);
  return materializeResult(ext.days, policy, ext.actions, false, initialMonthSpend, horizonN);
}

function resolveExistingPass(cfg, policy, startDate) {
  const mode = cfg.existing_pass_mode || 'none';
  const validDays = policy.valid_days || 31;
  if (mode === 'none') return null;

  if (mode === 'by_expiry') {
    const exp = parseDate(cfg.existing_expiry_date);
    if (!exp || diffDays(exp, startDate) < 0) return null;
    const endIdx = diffDays(exp, startDate);
    let rem;
    if (cfg.existing_remaining_rides === null || cfg.existing_remaining_rides === '' || cfg.existing_remaining_rides === undefined) {
      const estDays = buildTimeline(cfg, startDate, endIdx + 1);
      rem = estDays.reduce((acc, d) => acc + d.trips.length, 0);
    } else {
      rem = Math.max(0, Number(cfg.existing_remaining_rides));
    }
    return { id: 'existing', name: '已有次卡', expiry_date: fmtDate(exp), end_idx: endIdx, remaining_rides: rem };
  }

  if (mode === 'by_activation') {
    const tier = policy.pass_tiers.find((t) => t.id === cfg.existing_tier_id) || policy.pass_tiers[1];
    const act = parseDate(cfg.existing_activation_date);
    if (!act) return null;
    const exp = addDays(act, validDays - 1);
    if (diffDays(exp, startDate) < 0) return null;
    const endIdx = diffDays(exp, startDate);
    let rem;
    if (cfg.existing_remaining_rides === null || cfg.existing_remaining_rides === '' || cfg.existing_remaining_rides === undefined) {
      const pastSpan = diffDays(startDate, act);
      let usedEst = 0;
      if (pastSpan > 0) {
        const pastDays = buildTimeline(cfg, act, pastSpan);
        usedEst = pastDays.reduce((acc, d) => acc + d.trips.length, 0);
      }
      rem = Math.max(0, tier.rides - usedEst);
    } else {
      rem = Math.max(0, Number(cfg.existing_remaining_rides));
    }
    return { id: tier.id, name: '已有' + tier.name, expiry_date: fmtDate(exp), end_idx: endIdx, remaining_rides: rem };
  }
  return null;
}

function projectProfileProgress(profile, todayDate) {
  const today = todayDate || new Date();
  const todayS = fmtDate(today);
  const adopted = profile && profile.adopted_plan;
  if (!adopted || !adopted.calendar || !adopted.calendar.length) {
    return { has_adopted_plan: false, message: '' };
  }
  let activeP = null;
  (adopted.passes_schedule || []).forEach((ps) => {
    if (ps.activate_date <= todayS && todayS <= ps.natural_expiry) activeP = ps;
  });
  let prevRec = null;
  let monthSpend = 0;
  const todayMk = todayS.slice(0, 7);
  for (let i = 0; i < adopted.calendar.length; i++) {
    const cd = adopted.calendar[i];
    if (cd.date < todayS) {
      prevRec = cd;
      if (cd.month === todayMk) monthSpend = round2(monthSpend + (cd.metro_cash || 0));
    } else break;
  }
  if (activeP) {
    let rem = activeP.rides_total;
    if (prevRec && prevRec.active_pass_id === activeP.seq && prevRec.pass_remaining_after != null) {
      rem = prevRec.pass_remaining_after;
    }
    rem = Math.max(0, rem);
    const expD = parseDate(activeP.natural_expiry);
    const daysLeft = expD ? Math.max(0, diffDays(expD, today) + 1) : 0;
    const patch = (activeP.tier_id && activeP.tier_id !== 'existing')
      ? {
          start_date: todayS, existing_pass_mode: 'by_activation',
          existing_tier_id: activeP.tier_id, existing_activation_date: activeP.activate_date,
          existing_remaining_rides: rem, initial_month_spend: monthSpend
        }
      : {
          start_date: todayS, existing_pass_mode: 'by_expiry',
          existing_expiry_date: activeP.natural_expiry,
          existing_remaining_rides: rem, initial_month_spend: monthSpend
        };
    return {
      has_adopted_plan: true,
      suggested_config_patch: patch,
      message: `已接续上次采纳方案：截至 ${todayS}，${activeP.tier_name}（${activeP.activate_date}激活）预计剩 ${rem} 次、距到期 ${daysLeft} 天（${activeP.natural_expiry}）；本月交通卡累计约 ¥${monthSpend}。`
    };
  }
  return {
    has_adopted_plan: true,
    suggested_config_patch: { start_date: todayS, existing_pass_mode: 'none', initial_month_spend: monthSpend },
    message: `已接续上次方案：截至 ${todayS} 当前处于空卡期，本月交通卡累计约 ¥${monthSpend}，可从今日起重排。`
  };
}

// 回放 [startDate, todayDate - 1] 的历史日子：保留每日记录供日历查看与回溯修改，
// 并精确推算出“今日早晨”的初始状态（有效次卡到期日/剩余次数 + 当月交通卡累计金额）。
function replayPastWindow(cfg, policy, startDate, todayDate, adoptedPlan) {
  const pastLen = diffDays(todayDate, startDate);
  if (pastLen <= 0) return null;
  const clampedLen = Math.min(pastLen, 400);
  const actualStart = addDays(todayDate, -clampedLen);
  const todayS = fmtDate(todayDate);
  const todayMk = todayS.slice(0, 7);
  const threshold = Number(policy.monthly_threshold != null ? policy.monthly_threshold : 90);
  const discount = Number(policy.monthly_discount != null ? policy.monthly_discount : 0.9);
  const td = Number(policy.bus_transfer_discount != null ? policy.bus_transfer_discount : 1.0);
  const initM = Math.max(0, Number(cfg.initial_month_spend || 0));
  const initEx = resolveExistingPass(cfg, policy, actualStart);
  const pastDays = buildTimeline(cfg, actualStart, clampedLen);

  // 若存在上次保存的采纳方案，优先按其中真实已激活的历史次卡窗口回放（改历史行程时不会凭空改变过去买过的卡）
  const adoptedPasses = (adoptedPlan && Array.isArray(adoptedPlan.passes_schedule))
    ? adoptedPlan.passes_schedule.filter((p) => !p.is_existing && p.activate_date && p.activate_date < todayS)
    : [];

  let pastCal = [];
  let activePassState = null; // { tier_id, tier_name, expiry_date, remaining_rides }
  let endM = initM;

  if (adoptedPasses.length > 0 || initEx) {
    let m = initM;
    let prevM = pastDays.length ? pastDays[0].month : '';
    const initExSeg = initEx
      ? {
          seq: 0,
          is_existing: true,
          tier_id: initEx.id || 'existing',
          tier_name: initEx.name || '已有次卡',
          price: 0,
          expiry_date: initEx.expiry_date || '',
          rides_cap: initEx.remaining_rides || 0
        }
      : null;
    const passByStart = {};
    adoptedPasses.forEach((p, idx) => {
      passByStart[p.activate_date] = {
        seq: idx + 1,
        is_existing: false,
        tier_id: p.tier_id || 'p45',
        tier_name: p.tier_name || '次卡',
        price: p.price || 0,
        expiry_date: p.natural_expiry || p.end_date || '',
        rides_cap: p.rides_total || 0
      };
    });

    let curPassAtEnd = null;
    let di = 0;
    while (di < pastDays.length) {
      const day0 = pastDays[di];
      let segPass = null;
      if (passByStart[day0.date]) {
        segPass = passByStart[day0.date];
      } else if (di === 0 && initExSeg && day0.date <= initExSeg.expiry_date) {
        segPass = initExSeg;
      }

      if (segPass) {
        let segEndPast = di;
        while (segEndPast + 1 < pastDays.length) {
          const nxtDs = pastDays[segEndPast + 1].date;
          if (nxtDs > segPass.expiry_date || passByStart[nxtDs]) break;
          segEndPast += 1;
        }

        if (day0.month !== prevM) { m = 0; prevM = day0.month; }

        const spansFuture = (segEndPast === pastDays.length - 1) && (segPass.expiry_date >= todayS);
        const pastSlice = pastDays.slice(di, segEndPast + 1);
        let spanDays = pastSlice;
        if (spansFuture) {
          const expD = parseDate(segPass.expiry_date) || todayDate;
          const futLen = Math.max(1, Math.min(40, diffDays(expD, todayDate) + 1));
          const futDays = buildTimeline(cfg, todayDate, futLen);
          spanDays = pastSlice.concat(futDays);
        }

        const spanMonths = spanDays.map((d) => d.month);
        const spanPre = precomputeDayTrips(spanDays, threshold, discount, td);
        const pset = getBestPassSet(spanMonths, spanPre, 0, spanDays.length - 1, segPass.rides_cap, m, threshold, true);
        const sim = simulateDetailedWindow(spanDays, 0, spanDays.length - 1, pset, m, threshold, discount, td);
        const detsByLocal = {};
        sim.details.forEach((dItem) => {
          if (!detsByLocal[dItem.day_idx]) detsByLocal[dItem.day_idx] = [];
          detsByLocal[dItem.day_idx].push(dItem);
        });

        let rem = segPass.rides_cap;
        let exhaustedLogged = false;
        for (let localDi = 0; localDi < pastSlice.length; localDi++) {
          const day = pastSlice[localDi];
          const absDi = di + localDi;
          if (day.month !== prevM) { m = 0; prevM = day.month; }
          const passEvents = [];
          let passPurchaseCost = 0;
          if (localDi === 0) {
            if (segPass.is_existing) {
              passEvents.push({ type: 'existing', tier_name: segPass.tier_name, expiry_date: segPass.expiry_date });
            } else {
              passPurchaseCost = segPass.price;
              passEvents.push({
                type: 'activate', tier_name: segPass.tier_name,
                price: segPass.price, expiry_date: segPass.expiry_date
              });
            }
          }

          const dayTrips = [];
          let passRides = 0, cardRides = 0, busLegs = day.standalone_bus_legs || 0;
          let metroCash = 0, busCash = day.standalone_bus_cost || 0;
          (detsByLocal[localDi] || []).forEach((dItem) => {
            const itemCopy = Object.assign({}, dItem, { day_idx: absDi });
            dayTrips.push(itemCopy);
            if (itemCopy.method === 'pass') {
              passRides += 1;
              rem -= 1;
              if (rem === 0 && !exhaustedLogged) {
                exhaustedLogged = true;
                passEvents.push({ type: 'exhaust', tier_name: segPass.tier_name });
              }
            } else {
              cardRides += 1;
            }
            busLegs += (itemCopy.bus_before || 0) + (itemCopy.bus_after || 0);
            metroCash = round2(metroCash + (itemCopy.metro_cash || 0));
            busCash = round2(busCash + (itemCopy.bus_cash || 0));
            if (itemCopy.m_after != null) m = itemCopy.m_after;
          });

          if (day.date === segPass.expiry_date && rem > 0) {
            passEvents.push({ type: 'expire', tier_name: segPass.tier_name });
          }
          const mode = passRides > 0 && cardRides > 0 ? 'mixed'
            : (passRides > 0 ? 'pass' : (cardRides > 0 ? 'card' : 'rest'));
          pastCal.push({
            date: day.date, month: day.month, weekday: day.weekday, is_past: true,
            holiday_name: day.holiday.holiday_name, holiday_tag: day.holiday.tag,
            notes: day.notes || [],
            day_mode: mode, pass_rides: passRides, card_rides: cardRides, bus_legs: busLegs,
            metro_cash: metroCash, bus_cash: busCash,
            cash_cost: round2(metroCash + busCash),
            pass_purchase_cost: passPurchaseCost,
            active_pass_id: segPass.seq,
            active_pass_name: segPass.tier_name,
            pass_remaining_after: rem,
            pass_events: passEvents,
            trips: dayTrips,
            has_manual_override: dayTrips.some((t) => !!t.method_override)
          });
        }

        if (spansFuture && rem > 0) {
          curPassAtEnd = {
            tier_id: segPass.tier_id,
            tier_name: segPass.tier_name,
            expiry_date: segPass.expiry_date,
            remaining: rem
          };
        }
        di = segEndPast + 1;
      } else {
        const day = pastDays[di];
        if (day.month !== prevM) { m = 0; prevM = day.month; }
        const sim = simulateDetailedWindow(pastDays, di, di, new Set(), m, threshold, discount, td);
        m = sim.mOut;
        let busLegs = day.standalone_bus_legs || 0;
        let metroCash = 0, busCash = day.standalone_bus_cost || 0;
        sim.details.forEach((dItem) => {
          busLegs += (dItem.bus_before || 0) + (dItem.bus_after || 0);
          metroCash = round2(metroCash + (dItem.metro_cash || 0));
          busCash = round2(busCash + (dItem.bus_cash || 0));
        });
        const cardRides = sim.details.length;
        const mode = cardRides > 0 ? 'card' : 'rest';
        pastCal.push({
          date: day.date, month: day.month, weekday: day.weekday, is_past: true,
          holiday_name: day.holiday.holiday_name, holiday_tag: day.holiday.tag,
          notes: day.notes || [],
          day_mode: mode, pass_rides: 0, card_rides: cardRides, bus_legs: busLegs,
          metro_cash: metroCash, bus_cash: busCash,
          cash_cost: round2(metroCash + busCash),
          pass_purchase_cost: 0,
          active_pass_id: null,
          active_pass_name: '',
          pass_remaining_after: 0,
          pass_events: [],
          trips: sim.details,
          has_manual_override: sim.details.some((t) => !!t.method_override)
        });
        di += 1;
      }
    }

    endM = (pastDays.length && pastDays[pastDays.length - 1].month === todayMk) ? round2(m) : 0;
    if (curPassAtEnd && curPassAtEnd.expiry_date >= todayS && curPassAtEnd.remaining > 0) {
      activePassState = {
        id: curPassAtEnd.tier_id,
        name: curPassAtEnd.tier_name.startsWith('已有') ? curPassAtEnd.tier_name : ('已有' + curPassAtEnd.tier_name),
        expiry_date: curPassAtEnd.expiry_date,
        end_idx: diffDays(parseDate(curPassAtEnd.expiry_date), todayDate),
        remaining_rides: curPassAtEnd.remaining
      };
    }
  } else {
    // 未保存过采纳方案但起算日在过去：用 DP 回放历史段并得出今日初始状态
    const pastOpt = solveDP(pastDays, clampedLen, policy, policy.pass_tiers, true, initEx, initM);
    pastCal = (pastOpt.calendar || []).map((c) => Object.assign({}, c, { is_past: true }));
    const lastDay = pastCal.length ? pastCal[pastCal.length - 1] : null;
    if (lastDay && lastDay.month === todayMk) {
      let mSum = 0;
      for (let i = pastCal.length - 1; i >= 0; i--) {
        if (pastCal[i].month !== todayMk) break;
        mSum = round2(mSum + (pastCal[i].metro_cash || 0));
      }
      const mBase = (pastDays.length && pastDays[0].month === todayMk) ? initM : 0;
      endM = Math.min(threshold, round2(mBase + mSum));
    } else {
      endM = 0;
    }
    const activeP = (pastOpt.passes_schedule || []).find((p) => p.activate_date < todayS && todayS <= p.natural_expiry);
    if (activeP && lastDay && lastDay.pass_remaining_after > 0) {
      activePassState = {
        id: activeP.tier_id || 'existing',
        name: '已有' + (activeP.tier_name || '次卡'),
        expiry_date: activeP.natural_expiry,
        end_idx: diffDays(parseDate(activeP.natural_expiry), todayDate),
        remaining_rides: lastDay.pass_remaining_after
      };
    }
  }

  return {
    history_start_date: fmtDate(actualStart),
    past_calendar: pastCal,
    today_initial_month_spend: endM,
    today_existing_pass: activePassState
  };
}

function solveAllStrategies(cfg, opts) {
  const policy = Object.assign({}, DEFAULT_POLICY, cfg.policy || {});
  policy.pass_tiers = DEFAULT_PASS_TIERS;
  const rawStartDate = parseDate(cfg.start_date) || new Date();
  const todayDate = (opts && opts.todayDate) ? parseDate(fmtDate(opts.todayDate)) : parseDate(fmtDate(new Date()));
  const adoptedPlan = (opts && opts.adoptedPlan) || null;
  const horizonDays = Math.max(30, Math.min(365, Number(cfg.horizon_days || 365)));
  const validDays = policy.valid_days || 31;

  // 若起算日早于今天：先回放历史日子计算今日初始次卡与月累计，再从今天起推算完整 horizonDays
  let startDate = rawStartDate;
  let initialMonthSpend = Math.max(0, Number(cfg.initial_month_spend || 0));
  let existingPass = null;
  let pastReplay = null;

  if (todayDate && diffDays(todayDate, rawStartDate) > 0) {
    pastReplay = replayPastWindow(cfg, policy, rawStartDate, todayDate, adoptedPlan);
    startDate = todayDate;
    initialMonthSpend = pastReplay ? pastReplay.today_initial_month_spend : 0;
    existingPass = pastReplay ? pastReplay.today_existing_pass : null;
  } else {
    existingPass = resolveExistingPass(cfg, policy, startDate);
  }

  const daysFull = buildTimeline(cfg, startDate, horizonDays + validDays);

  const allTiers = policy.pass_tiers;
  const lockedId = String(cfg.locked_tier_id || '').trim();
  const lockedTiers = lockedId ? allTiers.filter((t) => t.id === lockedId) : allTiers;
  const tiersUse = lockedTiers.length ? lockedTiers : allTiers;

  const optMix = solveDP(daysFull, horizonDays, policy, tiersUse, true, existingPass, initialMonthSpend);
  const optUnrestricted = lockedId ? solveDP(daysFull, horizonDays, policy, allTiers, true, existingPass, initialMonthSpend) : null;
  const optSimple = solveDP(daysFull, horizonDays, policy, tiersUse, false, existingPass, initialMonthSpend);
  const cardOnly = simulateFixedStrategy(daysFull, horizonDays, policy, 'card_only', null, existingPass, initialMonthSpend);

  const contRes = tiersUse.map((t) => ({
    tier: t,
    res: simulateFixedStrategy(daysFull, horizonDays, policy, 'continuous', t, existingPass, initialMonthSpend)
  })).sort((a, b) => a.res.stats.avg_monthly_cost - b.res.stats.avg_monthly_cost);

  const m1Res = tiersUse.map((t) => ({
    tier: t,
    res: simulateFixedStrategy(daysFull, horizonDays, policy, 'monthly_first', t, existingPass, initialMonthSpend)
  })).sort((a, b) => a.res.stats.avg_monthly_cost - b.res.stats.avg_monthly_cost);

  const baseMonthly = optMix.stats.avg_monthly_cost;
  const baseMonthsStd = horizonDays / (365 / 12);
  const pack = (id, name, subtitle, badge, res) => {
    const diffMo = round2(res.stats.avg_monthly_cost - baseMonthly);
    const diffEq = Math.round(diffMo * baseMonthsStd * 10) / 10;
    return Object.assign({
      id, name, subtitle, badge,
      diff_vs_default: diffEq,
      diff_monthly_vs_default: diffMo
    }, res);
  };

  const strategies = [];
  if (lockedId) {
    strategies.push(pack('optimal_mix', `最优（锁定${tiersUse[0].name}）`, '仅用所选档位，动态避长假+单趟切码', '默认', optMix));
    if (optUnrestricted) strategies.push(pack('optimal_unrestricted', '不限档位全局最优', '跨周期自由混选 35/45/60/90 次卡', '参考', optUnrestricted));
  } else {
    strategies.push(pack('optimal_mix', '全局最优方案', '动态避长假选档 + 单趟精细选次卡/交通卡', '最省', optMix));
  }
  strategies.push(pack('optimal_simple', '省心不切码最优', '有卡全刷次卡不切码，仍避长假挑激活日', '省心', optSimple));
  strategies.push(pack('continuous_best', `无缝连开（${contRes[0].tier.name}）`, '到期/用完立即续开，不避长假', '对比', contRes[0].res));
  strategies.push(pack('monthly_first', `每月固定开卡（${m1Res[0].tier.name}）`, '每自然月机械开1张，不动态择日', '对比', m1Res[0].res));
  strategies.push(pack('card_only', '全程纯刷交通卡', '不买次卡，仅享换乘1元+满90元9折', '基准', cardOnly));

  // 合并本质相同的方案：
  // 1) 完全一致的购卡计划与费用直接合并
  // 2) 「无缝连开」与「每月固定开卡」若总花费和买卡档位分布完全一致，也自动折叠为一张对照卡
  const merged = [];
  const sigMap = {};
  const baseSigMap = {};
  strategies.forEach((s) => {
    const psSig = (s.passes_schedule || [])
      .map((p) => `${p.tier_id}:${p.activate_date}:${p.end_date}:${p.rides_used}`)
      .join('|');
    const sig = `${s.stats.total_cost}|${s.stats.pass_rides}|${s.stats.card_rides}|${psSig}`;
    const tc = s.stats.tier_counts || {};
    const tcSig = Object.keys(tc).sort().map((k) => `${k}:${tc[k]}`).join(',');
    const bSig = `${s.stats.total_cost}|${tcSig}`;
    const isFixedBase = s.id === 'continuous_best' || s.id === 'monthly_first';

    if (sigMap[sig] !== undefined) {
      const host = merged[sigMap[sig]];
      if (host.badges.indexOf(s.badge) < 0) host.badges.push(s.badge);
      host.merged_names.push(s.name);
    } else if (isFixedBase && baseSigMap[bSig] !== undefined) {
      const host = merged[baseSigMap[bSig]];
      if (host.badges.indexOf(s.badge) < 0) host.badges.push(s.badge);
      host.merged_names.push(s.name);
    } else {
      s.badges = [s.badge];
      s.merged_names = [];
      const idxM = merged.length;
      sigMap[sig] = idxM;
      if (isFixedBase) baseSigMap[bSig] = idxM;
      merged.push(s);
    }
  });
  const pastCal = (pastReplay && pastReplay.past_calendar) ? pastReplay.past_calendar : [];
  merged.forEach((s) => {
    if (s.merged_names.length) {
      s.subtitle = '同时等价于：' + s.merged_names.join(' / ');
    }
    if (pastCal.length) {
      const pastCopy = pastCal.map((c) => Object.assign({}, c, {
        trips: (c.trips || []).map((t) => Object.assign({}, t))
      }));
      s.calendar = pastCopy.concat(s.calendar || []);
    }
  });

  const rawOv = cfg.trip_method_overrides;
  const hasAnyOv = !!(rawOv && typeof rawOv === 'object' && Object.keys(rawOv).some((ds) => {
    const dv = rawOv[ds];
    return dv && typeof dv === 'object' && Object.keys(dv).some((k) => dv[k] === 'pass' || dv[k] === 'card');
  }));
  if (hasAnyOv) {
    const autoCfg = Object.assign({}, cfg, { trip_method_overrides: {} });
    const autoRes = solveAllStrategies(autoCfg, opts);
    const autoById = {};
    (autoRes.strategies || []).forEach((st) => { autoById[st.id] = st.calendar || []; });
    const autoFallback = (autoRes.strategies && autoRes.strategies[0] && autoRes.strategies[0].calendar) || [];
    merged.forEach((s) => {
      const refCal = autoById[s.id] || autoFallback;
      const autoMap = {};
      refCal.forEach((rcd) => {
        const rds = rcd.date || '';
        (rcd.trips || []).forEach((rt, ri) => {
          const tIdx = rt.trip_idx != null ? rt.trip_idx : ri;
          autoMap[`${rds}#${tIdx}`] = rt.method || '';
        });
      });
      (s.calendar || []).forEach((cd) => {
        const cds = cd.date || '';
        let anyDiff = false;
        (cd.trips || []).forEach((tr, ti) => {
          const tIdx = tr.trip_idx != null ? tr.trip_idx : ti;
          const autoM = autoMap[`${cds}#${tIdx}`];
          const diff = !!(tr.method_override && autoM !== undefined && tr.method !== autoM);
          tr.differs_from_auto = diff;
          if (diff) anyDiff = true;
        });
        cd.has_override_diff = anyDiff;
      });
    });
  } else {
    merged.forEach((s) => {
      (s.calendar || []).forEach((cd) => { cd.has_override_diff = false; });
    });
  }

  return {
    ok: true,
    start_date: fmtDate(startDate),
    end_date: fmtDate(addDays(startDate, horizonDays - 1)),
    history_start_date: pastReplay ? pastReplay.history_start_date : fmtDate(startDate),
    today_initial_state: pastReplay
      ? { month_spend: pastReplay.today_initial_month_spend, pass: pastReplay.today_existing_pass }
      : null,
    strategies: merged
  };
}

function buildReminderEvents(strategy, opts) {
  if (!strategy || !strategy.calendar) return [];
  const o = opts || {};
  const wantActivate = o.remind_activate !== false;
  const wantSwitch = o.remind_switch !== false;
  const advanceDays = Math.max(0, Number(o.advance_days || 0) | 0);
  const timeStr = String(o.remind_time || '06:00');
  const tm = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  const hh = tm ? Math.min(23, Math.max(0, Number(tm[1]))) : 6;
  const mm = tm ? Math.min(59, Math.max(0, Number(tm[2]))) : 0;
  const maxDays = Math.max(7, Number(o.scope_days || 90));

  const cal = strategy.calendar.slice(0, maxDays);
  const modeLabel = { pass: '刷次卡', card: '刷交通卡', mixed: '当天混用(部分次卡+部分交通卡)' };
  const byTargetDate = {};

  function pushEv(targetDateStr, title, desc, kind) {
    if (!byTargetDate[targetDateStr]) {
      byTargetDate[targetDateStr] = { target_date: targetDateStr, titles: [], descs: [], kinds: [] };
    }
    const g = byTargetDate[targetDateStr];
    g.titles.push(title);
    g.descs.push(desc);
    if (g.kinds.indexOf(kind) < 0) g.kinds.push(kind);
  }

  let prevMode = '';
  for (let i = 0; i < cal.length; i++) {
    const cd = cal[i];
    if (wantActivate) {
      (cd.pass_events || []).forEach((ev) => {
        if (ev.type === 'activate') {
          pushEv(
            cd.date,
            `激活上海地铁${ev.tier_name}(¥${ev.price})`,
            `建议 ${cd.date} 激活${ev.tier_name}（¥${ev.price}），预计用到 ${ev.expiry_date}（买后7天内须激活）。`,
            'activate'
          );
        }
      });
    }
    if (wantSwitch && cd.day_mode !== 'none') {
      if (prevMode && cd.day_mode !== prevMode) {
        const fromL = modeLabel[prevMode] || prevMode;
        const toL = modeLabel[cd.day_mode] || cd.day_mode;
        pushEv(
          cd.date,
          `地铁改用「${toL}」`,
          `${cd.date} 刷卡方式由「${fromL}」切换为「${toL}」（次卡${cd.pass_rides}趟 / 交通卡${cd.card_rides}趟）。`,
          'switch'
        );
      }
      prevMode = cd.day_mode;
    }
  }

  const out = [];
  Object.keys(byTargetDate).sort().forEach((ds) => {
    const g = byTargetDate[ds];
    const targetD = parseDate(ds);
    const remindD = addDays(targetD, -advanceDays);
    const startDt = new Date(remindD.getFullYear(), remindD.getMonth(), remindD.getDate(), hh, mm, 0);
    const endDt = new Date(startDt.getTime() + 15 * 60 * 1000);
    const advTag = advanceDays > 0 ? `[提前${advanceDays}天] ` : '';
    out.push({
      target_date: ds,
      remind_date: fmtDate(remindD),
      remind_time: `${pad2(hh)}:${pad2(mm)}`,
      start_sec: Math.floor(startDt.getTime() / 1000),
      end_sec: Math.floor(endDt.getTime() / 1000),
      title: `沪铁提醒：${advTag}${g.titles.join(' + ')}`,
      description: g.descs.join('\n'),
      kinds: g.kinds
    });
  });
  return out;
}

function matchRecurringRuleOnDate(r, ds, fallbackAnchorStr) {
  if (!r || r.enabled === false) return false;
  if (r.start_date && ds < r.start_date) return false;
  if (r.end_date && ds > r.end_date) return false;
  if (Array.isArray(r.excluded_dates) && r.excluded_dates.indexOf(ds) >= 0) return false;
  const d = parseDate(ds);
  if (!d) return false;
  const hinfo = getHolidayInfo(d);
  if (r.follow_holidays && hinfo.is_holiday) return false;
  if ((r.kind || 'weekdays') === 'weekdays') {
    const wd = getWeekdayMon0(d);
    return (r.weekdays || []).map(Number).indexOf(wd) >= 0;
  }
  const rInt = Math.max(1, Number(r.interval_days || 7));
  const rAnc = parseDate(r.anchor_date || r.start_date || fallbackAnchorStr) || d;
  const delta = diffDays(d, rAnc);
  return delta >= 0 && delta % rInt === 0;
}

module.exports = {
  DEFAULT_POLICY,
  fmtDate,
  solveAllStrategies,
  projectProfileProgress,
  buildReminderEvents,
  matchRecurringRuleOnDate
};
