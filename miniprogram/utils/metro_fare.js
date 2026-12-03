// 上海地铁站点搜索与 2026-12-01 新票价离线计算引擎
const RAW = require('./metro_graph_data.js');

const STATIONS = RAW.stations; // [[name, py, linesStr, onlySpecial], ...]
const EDGES = RAW.edges;       // [[u, v, dist, lineName, isSpecial], ...]

const NAME_TO_IDX = {};
const ADJ = new Array(STATIONS.length);
for (let i = 0; i < STATIONS.length; i++) {
  NAME_TO_IDX[STATIONS[i][0]] = i;
  ADJ[i] = [];
}
for (let i = 0; i < EDGES.length; i++) {
  const e = EDGES[i];
  ADJ[e[0]].push([e[1], e[2], e[3], e[4]]);
  ADJ[e[1]].push([e[0], e[2], e[3], e[4]]);
}

function calcMetroFare2026(km) {
  if (km <= 4) return 3;
  if (km <= 8) return 4;
  if (km <= 12) return 5;
  if (km <= 16) return 6;
  if (km <= 23) return 7;
  if (km <= 30) return 8;
  if (km <= 40) return 9;
  if (km <= 50) return 10;
  return Math.min(15, 10 + Math.ceil((km - 50) / 15));
}

function searchStations(query, limit) {
  const q = String(query || '').trim().toLowerCase();
  const qns = q.replace(/\s+/g, '');
  const lim = limit || 20;
  const out = [];
  for (let i = 0; i < STATIONS.length; i++) {
    const st = STATIONS[i];
    const name = st[0];
    const py = st[1];
    const lines = st[2];
    const nl = name.toLowerCase();
    let score = 99;
    if (!q) score = 1;
    else if (nl === q) score = 0;
    else if (nl.indexOf(q) === 0) score = 1;
    else if (nl.indexOf(q) >= 0) score = 2;
    else if (py.indexOf(qns) === 0) score = 3;
    else if (py.indexOf(qns) >= 0) score = 4;
    else if (lines.toLowerCase().indexOf(q) >= 0) score = 5;
    else continue;
    out.push({ score, name, lines, only_special: !!st[3] });
  }
  out.sort((a, b) => (a.score - b.score) || (a.name.length - b.name.length) || a.name.localeCompare(b.name));
  return out.slice(0, lim);
}

function runDijkstra(startIdx, endIdx, allowSpecial) {
  const n = STATIONS.length;
  const dist = new Float64Array(n);
  const prev = new Int32Array(n);
  const prevLine = new Array(n);
  const visited = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    dist[i] = 1e18;
    prev[i] = -1;
    prevLine[i] = '';
  }
  dist[startIdx] = 0;

  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    let bestD = 1e18;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < bestD) {
        bestD = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === endIdx) break;
    visited[u] = 1;
    const nbs = ADJ[u];
    for (let j = 0; j < nbs.length; j++) {
      const nb = nbs[j];
      const v = nb[0], w = nb[1], ln = nb[2], isSp = nb[3];
      if (isSp && !allowSpecial) continue;
      const nd = bestD + w;
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        prevLine[v] = ln;
      }
    }
  }

  if (dist[endIdx] >= 1e17) return null;
  const nodes = [];
  const lines = [];
  let cur = endIdx;
  while (cur !== -1 && cur !== startIdx) {
    nodes.push(STATIONS[cur][0]);
    lines.push(prevLine[cur]);
    cur = prev[cur];
  }
  nodes.push(STATIONS[startIdx][0]);
  nodes.reverse();
  lines.reverse();
  return { dist: dist[endIdx], nodes, lines };
}

function estimateFare(origin, dest) {
  const o = String(origin || '').trim();
  const d = String(dest || '').trim();
  if (!o || !d) return { ok: false, error: '请输入起点和终点站名' };
  const oi = NAME_TO_IDX[o];
  const di = NAME_TO_IDX[d];
  if (oi === undefined) return { ok: false, error: '未找到起点站：' + o };
  if (di === undefined) return { ok: false, error: '未找到终点站：' + d };
  if (oi === di) {
    return {
      ok: true, origin: o, dest: d, distance_km: 0, stops: 0, fare: 3,
      pass_eligible: !STATIONS[oi][3], lines_used: [STATIONS[oi][2].split('/')[0]],
      transfers: [], note: '同站进出按起步价 3 元计算'
    };
  }
  let res = runDijkstra(oi, di, false);
  let usedSpecial = false;
  if (!res) {
    res = runDijkstra(oi, di, true);
    usedSpecial = true;
  }
  if (!res) return { ok: false, error: '未找到连通路径' };

  const linesUsed = [];
  const transfers = [];
  let prevLn = '';
  for (let i = 0; i < res.lines.length; i++) {
    const ln = res.lines[i];
    if (ln && ln !== prevLn) {
      linesUsed.push(ln);
      if (prevLn) transfers.push(res.nodes[i]);
      prevLn = ln;
    }
  }
  return {
    ok: true,
    origin: o,
    dest: d,
    distance_km: Math.round(res.dist * 100) / 100,
    stops: Math.max(0, res.nodes.length - 1),
    fare: calcMetroFare2026(res.dist),
    pass_eligible: !usedSpecial,
    lines_used: linesUsed,
    transfers,
    note: usedSpecial
      ? '路径含市域/磁浮线，计次票不适用该段，建议手动确认票价'
      : '按 2026-12-01 新票价里程阶梯估算（可手动微调）'
  };
}

module.exports = {
  STATION_COUNT: STATIONS.length,
  searchStations,
  estimateFare,
  calcMetroFare2026
};
