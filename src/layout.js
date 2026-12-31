"use strict";
// 다이어그램 자동 배치. 좌표는 모두 여기서 정하고 엔진은 그대로 그리기만 합니다.
// 가독성 규칙: 선은 도형을 가로지르지 않고, 글자는 도형·선·다른 글자와 겹치지 않는 자리에 둡니다.

const { framesOf, span } = require("./frames");
const LABEL_H = 14;
function textWidth(s) { let w = 0; for (const c of String(s)) w += c.charCodeAt(0) > 255 ? 13 : 7; return w; }
const avg = a => a.reduce((s, x) => s + x, 0) / a.length;
const R = Math.round;

// 순서를 지키면서 원하는 위치(want)에 가장 가깝게 놓기. ext(n) = [앞쪽 길이, 뒤쪽 길이]
function place(items, want, gap, ext) {
  const offs = []; let acc = 0;
  items.forEach((n, i) => { if (i) acc += ext(items[i - 1])[1] + ext(n)[0] + gap; offs.push(acc); });
  const pools = [], out = [];
  items.forEach((n, i) => {
    let p = { sum: want[i] - offs[i], cnt: 1 };
    while (pools.length && pools[pools.length - 1].sum / pools[pools.length - 1].cnt > p.sum / p.cnt) { const q = pools.pop(); p = { sum: p.sum + q.sum, cnt: p.cnt + q.cnt }; }
    pools.push(p);
  });
  for (const p of pools) for (let k = 0; k < p.cnt; k++) out.push(p.sum / p.cnt + offs[out.length]);
  return out;
}

// ── 라벨 자리 찾기 ──────────────────────────────────────────────────────
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function crosses(p, q, r) { // 선분과 사각형이 만나는지
  let t0 = 0, t1 = 1; const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [d, a] of [[-dx, p[0] - r.x], [dx, r.x + r.w - p[0]], [-dy, p[1] - r.y], [dy, r.y + r.h - p[1]]]) {
    if (d === 0) { if (a < 0) return false; } else { const t = a / d; if (d < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } }
  }
  return t0 <= t1;
}
const segments = pts => pts.slice(1).map((p, i) => [pts[i], p]);

// want: [{ line, text, from: "start"|"end" }] → 각 라벨의 가운데 좌표. lines: 모든 선의 점 목록
function placeLabels(wants, lines, boxes) {
  const segs = lines.flatMap(segments), done = []; let worst = 0;
  const out = wants.map(w => {
    const W = textWidth(w.text) + 4, own = segments(lines[w.line]), total = own.reduce((s, [p, q]) => s + Math.hypot(q[0] - p[0], q[1] - p[1]), 0);
    let best = null, run = 0;
    for (const [p, q] of own) {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 1) continue;
      const u = [(q[0] - p[0]) / len, (q[1] - p[1]) / len], off = Math.abs(u[1]) * W / 2 + Math.abs(u[0]) * LABEL_H / 2 + 4;
      for (let t = 0; t <= len; t += Math.max(6, len / 24)) for (const side of [1, -1]) {
        const c = [p[0] + u[0] * t - u[1] * off * side, p[1] + u[1] * t + u[0] * off * side], r = { x: c[0] - W / 2, y: c[1] - LABEL_H / 2, w: W, h: LABEL_H };
        const pad = { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 };
        let cost = (r.x < 4 || r.y < 4 ? 500 : 0) + 1000 * (boxes.filter(b => hit(b, r)).length + done.filter(b => hit(b, pad)).length) + 400 * segs.filter(s => crosses(s[0], s[1], pad)).length;
        const d = run + t; cost += (w.from === "end" ? total - d : w.from === "mid" ? Math.abs(d - total / 2) : d) * 0.4 + (side < 0 ? 1 : 0);
        if (!best || cost < best.cost) best = { cost, c, r };
      }
      run += len;
    }
    if (!best) return null;
    done.push(best.r); worst = Math.max(worst, best.cost >= 400 ? best.cost : 0);
    return best.c.map(R);
  });
  return { out, worst };
}

// ── 층 배치(활동, 클래스) ───────────────────────────────────────────────
// apart: 통로에서 세로선끼리 포개지지 않게 높이를 정함
// lanes: 스윔레인마다 최소 폭. 노드의 lane 은 그 안에서의 번호이고, 레인은 왼쪽부터 놓습니다.
// 노드의 pre, extra: 왼쪽과 오른쪽에 더 비워 둘 폭. pin: "top" 이면 맨 위층, "bottom" 이면 맨 아래층에 둠. join: 들어오는 선을 한 점에 모음. rim: 안에 다른 것이 있어 선을 테두리까지만 그음
// 선의 tag: 글자 자리 { pre, w, h }. 선의 가운데 층에 자리를 잡아 두므로 다른 것과 겹치지 않습니다. fa, fb: 도형 가운데에서 잰, 선이 붙을 자리. room: 선 사이의 최소 간격
// 위에서 내려오는 선(x1)이 다른 선이 내려가는 자리(x2)와 가까우면 먼저 꺾어야 포개지지 않습니다. 그 순서를 지키며 높이를 정합니다.
function stack(list) {
  const over = (a, b) => a !== b && a.group !== b.group && Math.abs(a.x1 - b.x2) < 12, rest = [...list].sort((a, b) => Math.abs(a.x1 - a.x2) - Math.abs(b.x1 - b.x2)), done = []; let rows = 0, cuts = 0;
  while (rest.length) {
    let j = rest.find(b => !rest.some(a => over(a, b)));
    if (!j) { // 서로 자리를 바꾸는 선이라 순서가 없습니다. 하나를 중간에서 한 번 더 꺾습니다.
      j = rest.reduce((a, b) => (Math.abs(a.x1 - a.x2) >= Math.abs(b.x1 - b.x2) ? a : b)); const busy = [...rest, ...done].flatMap(q => [q.x1, q.x2]), mid = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map(t => R(j.x1 + (j.x2 - j.x1) * t)), x = mid.find(m => busy.every(q => Math.abs(q - m) >= 12)) || mid[0];
      if (cuts++ < list.length) { const tail = { ...j, x1: x }; j.x2 = x; j.e.jogs.splice(j.e.jogs.indexOf(j) + 1, 0, tail); rest.push(tail); if (rest.some(a => over(a, j))) continue; }
    }
    rest.splice(rest.indexOf(j), 1); const lo = Math.min(j.x1, j.x2) - 8, hi = Math.max(j.x1, j.x2) + 8;
    j.lane = Math.max(0, ...done.filter(a => over(a, j)).map(a => a.lane + 1)); while (done.some(a => a.lane === j.lane && a.group !== j.group && a.hi >= lo && a.lo <= hi)) j.lane++;
    j.lo = lo; j.hi = hi; done.push(j); rows = Math.max(rows, j.lane + 1);
  }
  return rows;
}
function layered(nodes, edges, { gapX, gapY, merge, lanes, lanePad = 18, apart, wrap = 1200 }) {
  const N = new Map(nodes.map(n => [n.id, { extra: 0, ...n, out: [], in: [], rank: 0 }]));
  const E = edges.map((e, i) => ({ i, a: N.get(e.from), b: N.get(e.to), back: false, tag: e.tag, len: e.tag ? 2 : 1, fa: e.fa, fb: e.fb, room: e.room || 0 })).filter(e => e.a && e.b && e.a !== e.b);
  E.forEach(e => { e.a.out.push(e); e.b.in.push(e); });
  const ext = n => [n.w / 2 + (n.pre || 0), n.w / 2 + n.extra], joins = n => merge || n.join;

  const state = new Map(); // 되돌아가는 선(반복) 찾기
  const dfs = n => { state.set(n, 1); for (const e of n.out) { if (state.get(e.b) === 1) e.back = true; else if (!state.has(e.b)) dfs(e.b); } state.set(n, 2); };
  for (const n of N.values()) if (!n.in.length) dfs(n);
  for (const n of N.values()) if (!state.has(n)) dfs(n);
  const memo = new Map(), pinned = [...N.values()].some(n => n.pin === "top"), floor = n => (pinned && n.pin !== "top" ? 1 : 0);
  const rank = n => { if (memo.has(n)) return memo.get(n); memo.set(n, 0); const r = Math.max(floor(n), ...n.in.filter(e => !e.back).map(e => rank(e.a) + e.len)); memo.set(n, r); return r; };
  const linked = [...N.values()].filter(n => n.in.length + n.out.length), alone = [...N.values()].filter(n => !(n.in.length + n.out.length));
  linked.forEach(n => { n.rank = rank(n); });
  linked.filter(n => !n.in.some(e => !e.back) && n.out.some(e => !e.back)).forEach(n => { n.rank = Math.max(floor(n), Math.min(...n.out.filter(e => !e.back).map(e => e.b.rank - e.len))); });
  const inner = linked.filter(n => !n.pin), last = () => Math.max(...inner.map(n => n.rank));
  linked.forEach(n => { if (n.pin) n.rank = n.pin === "top" ? 0 : last() + 1; });

  const rows = [], near = new Map(), put = n => (rows[n.rank] ||= []).push(n);
  const tie = (a, b) => { for (const [p, q] of [[a, b], [b, a]]) { if (!near.has(p)) near.set(p, []); near.get(p).push(q); } };
  linked.sort((a, b) => a.rank - b.rank).forEach(put);
  for (const e of E) { // 긴 선과 되돌아가는 선이 지나갈 자리
    e.chain = []; const middle = e.a.rank + 1 + Math.floor((e.b.rank - e.a.rank - 2) / 2);
    const slot = (r, beside) => { const d = { dummy: true, w: 14, h: 0, extra: 0, rank: r, beside, lane: (beside || e.b).lane }; e.chain.push(d); put(d); };
    if (e.back) for (let r = e.a.rank; r >= e.b.rank; r--) slot(r, r === e.a.rank ? e.a : r === e.b.rank ? e.b : null);
    else for (let r = e.a.rank + 1; r < e.b.rank; r++) { slot(r, null); if (e.tag && r === middle) { e.spot = e.chain[e.chain.length - 1]; Object.assign(e.spot, { h: e.tag.h, pre: e.tag.pre || 0, extra: e.tag.w }); } }
    const seq = e.back ? e.chain : [e.a, ...e.chain, e.b];
    for (let k = 1; k < seq.length; k++) tie(seq[k - 1], seq[k]);
  }
  for (let r = 0; r < rows.length; r++) rows[r] ||= [];
  const index = () => rows.forEach(r => r.forEach((n, i) => { n.pos = i; }));
  // 되돌아가는 선은 도형 바로 왼쪽으로 지나가게 합니다(오른쪽은 조건 글자 자리).
  const besides = () => rows.forEach((r, k) => { const d = r.filter(n => n.beside); if (!d.length) return; const rest = r.filter(n => !n.beside); d.forEach(n => rest.splice(rest.indexOf(n.beside), 0, n)); rows[k] = rest; }) || (lanes && rows.forEach(r => r.sort((a, b) => a.lane - b.lane)));
  const crossings = () => {
    let c = 0;
    for (let r = 0; r + 1 < rows.length; r++) {
      const s = rows[r].flatMap(n => (near.get(n) || []).filter(m => m.rank === r + 1).map(m => [n.pos, m.pos]));
      for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) if ((s[i][0] - s[j][0]) * (s[i][1] - s[j][1]) < 0) c++;
    }
    return c;
  };
  besides(); index();
  let best = rows.map(r => [...r]), bestC = crossings();
  for (let t = 0; t < 16 && bestC; t++) {
    const down = t % 2 === 0, order = rows.map((_, i) => i); if (!down) order.reverse();
    for (const r of order) {
      const key = new Map(rows[r].map(n => { const m = (near.get(n) || []).filter(x => x.rank === r + (down ? -1 : 1)); return [n, m.length ? avg(m.map(x => x.pos)) : n.pos]; }));
      rows[r].sort((a, b) => key.get(a) - key.get(b) || a.pos - b.pos); rows[r].forEach((n, i) => { n.pos = i; });
    }
    besides(); index();
    const c = crossings();
    if (c < bestC) { bestC = c; best = rows.map(r => [...r]); }
  }
  best.forEach((r, i) => { rows[i] = r; }); index();

  let edge = 20; const LANE_PAD = lanePad;
  const bounds = (lanes || []).map((min, l) => { const w = Math.max(min, ...rows.map(r => { const p = r.filter(n => n.lane === l); return p.reduce((s, n) => s + n.w + n.extra, 0) + gapX * Math.max(0, p.length - 1) + 2 * LANE_PAD; })); return [edge, edge += R(w)]; });
  const setX = (r, want) => {
    if (!lanes) { place(rows[r], rows[r].map(want), gapX, ext).forEach((x, i) => { rows[r][i].x = x; }); return; }
    bounds.forEach(([a, b], l) => {
      const p = rows[r].filter(n => n.lane === l), x = place(p, p.map(want), gapX, ext); let lo = a + LANE_PAD, hi = b - LANE_PAD;
      p.forEach((n, i) => { x[i] = Math.max(x[i], lo + ext(n)[0]); lo = x[i] + ext(n)[1] + gapX; });
      for (let i = p.length - 1; i >= 0; i--) { x[i] = Math.min(x[i], hi - ext(p[i])[1]); hi = x[i] - ext(p[i])[0] - gapX; p[i].x = x[i]; }
    });
  };
  rows.forEach((_, r) => setX(r, n => n.pos * 10));
  // 레인이 있으면 같은 레인의 이웃에만 맞춥니다. 이웃이 모두 다른 레인이면 레인 가운데에 둡니다.
  const pull = (n, m) => { if (!lanes) return m.length ? avg(m.map(x => x.x)) : n.x; m = m.filter(x => x.lane === n.lane); return m.length ? avg(m.map(x => x.x)) : (bounds[n.lane][0] + bounds[n.lane][1]) / 2; };
  for (let t = 0; t < 24; t++) {
    const order = rows.map((_, i) => i); if (t % 2) order.reverse();
    for (const r of order) setX(r, n => pull(n, near.get(n) || []));
  }
  for (let r = lanes ? rows.length : 1; r < rows.length; r++) setX(r, n => pull(n, (near.get(n) || []).filter(x => x.rank === r - 1)));
  const all = rows.flat(), minX = all.length ? Math.min(...all.map(n => n.x - ext(n)[0])) : 0;
  all.forEach(n => { n.x = R(lanes ? n.x : n.x + 40 - minX); });
  const was = new Map(all.map(n => [n, n.x])); // 막대를 옮기기 전의 자리
  for (const n of linked) if (n.bar) { // 막대는 이어지는 흐름을 모두 덮을 만큼 늘립니다. 레인을 넘어가도 되지만 상관없는 레인까지 뻗지는 않습니다.
    if (lanes) {
      const xs = [n.x, ...(near.get(n) || []).map(m => was.get(m))]; let lo = Math.min(...xs, n.x - 24) - 16, hi = Math.max(...xs, n.x + 24) + 16;
      for (const m of rows[n.rank]) if (m !== n) { if (m.x < n.x) lo = Math.max(lo, m.x + m.w / 2 + 16); else hi = Math.min(hi, m.x - m.w / 2 - 16); }
      n.w = 2 * R((hi - lo) / 2); n.x = R((lo + hi) / 2); continue;
    }
    let half = Math.max(24, ...(near.get(n) || []).map(m => Math.abs(m.x - n.x))) + 16; for (const m of rows[n.rank]) if (m !== n) half = Math.min(half, Math.abs(m.x - n.x) - (apart ? ext(m)[m.x < n.x ? 1 : 0] : m.w / 2) - 16);
    n.w = 2 * R(Math.max(24, half));
  }

  // 선이 도형의 위·아래 변에 붙는 위치. 여러 선이면 폭을 나누어 씁니다.
  const nextOf = e => e.chain[0] || e.b, prevOf = e => e.chain[e.chain.length - 1] || e.a;
  const free = (row, x1, x2, except) => !row.some(n => n !== except && (!n.dummy || n.extra) && n.x - n.w / 2 - 6 < Math.max(x1, x2) && n.x + n.w / 2 + (merge ? 0 : n.extra) + 6 > Math.min(x1, x2));
  for (const n of linked) {
    const outs = n.out.filter(e => !e.back), ins = n.in.filter(e => !e.back), leftBusy = n.in.some(e => e.back);
    if (n.diamond) for (const dir of [-1, 1]) {
      // 갈래가 여럿이면 가장 바깥 것만 옆 꼭짓점에서, 나머지는 아래에서 나갑니다.
      const aim = e => { const m = nextOf(e), r = m.w / 2 - 6; return m.bar ? Math.max(m.x - r, Math.min(m.x + r, n.x)) : m.x; }; // 막대는 가까운 곳으로 곧장 내려갑니다.
      const c = outs.filter(e => Math.sign(aim(e) - n.x) === dir).sort((a, b) => Math.abs(aim(b) - n.x) - Math.abs(aim(a) - n.x));
      if (c.length && !(dir < 0 && leftBusy) && Math.abs(aim(c[0]) - n.x) > n.w / 2 + 8 && free(rows[n.rank], n.x, aim(c[0]), n)) c[0].side = true;
    }
    const spread = (list, key, other) => {
      list = list.filter(e => key === "pb" || !e.side); list.sort((a, b) => other(a).x - other(b).x);
      if (n.bar) { list.forEach(e => { e[key] = R(Math.max(n.x - n.w / 2 + 6, Math.min(n.x + n.w / 2 - 6, other(e).x))); }); return; }
      const fix = key === "pa" ? "fa" : "fb", taken = list.filter(e => e[fix] !== undefined).map(e => (e[key] = R(n.x + e[fix]))), room = Math.max(26, ...list.map(e => e.room)); list = list.filter(e => e[fix] === undefined);
      const span = Math.min(n.w * (room > 26 ? 0.9 : 0.7), (list.length - 1) * (n.diamond ? 8 : room));
      list.forEach((e, i) => { e[key] = R(list.length === 1 ? n.x : n.x - span / 2 + (span * i) / (list.length - 1)); while (taken.some(t => Math.abs(t - e[key]) < 14)) e[key] += 14; });
    };
    spread(outs, "pa", nextOf);
    if (joins(n) && !n.bar) ins.forEach(e => { e.pb = n.x; }); else spread(ins, "pb", prevOf);
  }
  // 살짝 어긋난 선은 곧게 폅니다.
  for (const e of E) if (!e.back && !e.side && !e.chain.length && e.fa === undefined && e.fb === undefined && Math.abs(e.pa - e.pb) < 16 && !e.a.diamond && !joins(e.b)) e.pb = e.b.in.filter(x => !x.back).length === 1 ? e.pa : e.pb;

  // 층 사이 통로에서 가로로 움직이는 구간을 서로 다른 높이에 배정
  const corridor = rows.map(() => []);
  for (const e of E) {
    const seq = e.back ? [...e.chain].reverse() : [e.a, ...e.chain, e.b]; e.jogs = [];
    for (let k = 1; k < seq.length; k++) {
      const x1 = k === 1 && !e.back ? (e.side ? nextOf(e).x : e.pa) : seq[k - 1].x, x2 = k === seq.length - 1 && !e.back ? e.pb : seq[k].x;
      const j = { e, x1: e.side && k === 1 && seq.length === 2 ? e.pb : x1, x2, r: seq[k - 1].rank, group: joins(e.b) && !e.b.bar && k === seq.length - 1 && !e.back ? e.b : e, lane: 0 };
      if (e.side && k === 1) j.x1 = seq.length === 2 ? e.pb : seq[1].x;
      e.jogs.push(j); if (Math.abs(j.x1 - j.x2) > 1) corridor[j.r].push(j);
    }
  }
  const used = corridor.map(list => {
    if (apart) return stack(list);
    const tracks = [];
    list.sort((a, b) => Math.abs(a.x1 - a.x2) - Math.abs(b.x1 - b.x2));
    for (const j of list) {
      const lo = Math.min(j.x1, j.x2) - 8, hi = Math.max(j.x1, j.x2) + 8;
      let t = tracks.findIndex(tr => tr.every(o => o.group === j.group || o.hi < lo || o.lo > hi)); if (t < 0) { t = tracks.length; tracks.push([]); }
      tracks[t].push({ lo, hi, group: j.group }); j.lane = t;
    }
    return tracks.length;
  });
  let y = lanes ? 70 : 40; const bottom = [], high = [];
  rows.forEach((r, i) => { const h = Math.max(20, ...r.map(n => n.h)); r.forEach(n => { n.y = R(y + h / 2); }); bottom.push(y + h); high.push(Math.max(gapY, 30 + 16 * used[i])); y += h + high[i]; });
  const laneY = j => R(bottom[j.r] + high[j.r] / 2 + (j.lane - (used[j.r] - 1) / 2) * 16);

  const end = bottom.length ? bottom[bottom.length - 1] : y, lines = edges.map(() => null);
  for (const e of E) {
    let pts;
    if (e.back) {
      pts = [[e.b.x, e.b.y], [e.chain[e.chain.length - 1].x, e.b.y]];
      e.jogs.forEach(j => pts.push([j.x1, laneY(j)], [j.x2, laneY(j)]));
      pts.push([e.chain[0].x, e.a.y], [e.a.x, e.a.y]); pts.reverse();
    } else {
      pts = e.side ? [[e.a.x, e.a.y], [e.jogs[0].x1, e.a.y]] : [[e.pa, e.fa !== undefined ? e.a.y + e.a.h / 2 : e.a.rim ? e.a.y + e.a.h / 2 - 8 : e.a.y]];
      e.jogs.forEach(j => pts.push([j.x1, laneY(j)], [j.x2, laneY(j)]));
      pts.push([e.pb, e.fb !== undefined ? e.b.y - e.b.h / 2 : e.b.rim ? e.b.y - e.b.h / 2 + 8 : e.b.y]);
    }
    lines[e.i] = simplify(pts);
  }
  let x = 40, h = 0; // 관계가 없는 도형은 아래에 줄지어 놓기
  for (const n of alone) { if (x > 40 && x + n.w > wrap) { x = 40; y += h + gapY; h = 0; } n.x = R(x + ext(n)[0]); n.y = R(y + n.h / 2); x += ext(n)[0] + ext(n)[1] + gapX; h = Math.max(h, n.h); }
  return { box: new Map([...N.values()].map(n => [n.id, { x: R(n.x - n.w / 2), y: R(n.y - n.h / 2), w: n.w, h: n.h }])), lines, bounds, end,
    // 글자 자리: 선이 지나는 x, 그 층의 가운데와 높이
    spots: edges.map((_, i) => { const e = E.find(x => x.i === i); return e && e.spot ? { x: e.spot.x, y: e.spot.y, h: 2 * (bottom[e.spot.rank] - e.spot.y) } : null; }),
    right: Math.max(0, ...rows.flat().concat(alone).map(n => n.x + ext(n)[1]), ...lines.flatMap(l => (l || []).map(p => p[0]))), left: Math.min(...rows.flat().concat(alone).map(n => n.x - ext(n)[0]), ...lines.flatMap(l => (l || []).map(p => p[0]))), bottom: Math.max(40, ...rows.flat().concat(alone).map(n => n.y + n.h / 2)) };
}
function simplify(pts) {
  const out = [];
  for (const p of pts.map(c => c.map(R))) {
    const a = out[out.length - 1], b = out[out.length - 2];
    if (a && a[0] === p[0] && a[1] === p[1]) continue;
    if (b && ((a[0] === b[0] && a[0] === p[0]) || (a[1] === b[1] && a[1] === p[1]))) out[out.length - 1] = p; else out.push(p);
  }
  return out;
}

// ── 담는 배치(상태, 컴포넌트, 배치) ──────────────────────────────────────
// items: { id, in, w, h, head, title, flush, side } 안에 다른 항목이 있으면 감쌀 만큼 늘립니다. head: 이름이 차지하는 높이, title: 가운데에 쓰는 이름의 폭, flush: 왼쪽에 붙여 쓰는 글자의 폭, side: 오른쪽에 더 둘 폭, first: 맨 앞에 놓기
// edges: { from, to, tag, room }. 테두리를 넘는 선은 층마다 나누어 놓은 뒤 이어 붙입니다.
function nested(items, edges, gap) {
  let best = null, hint = null;
  for (let t = 0; t < 4; t++) { const r = nestedOnce(items, edges, gap, hint); if (!best || r.tangle < best.tangle) best = r; if (!r.tangle || !items.some(n => n.in !== undefined)) break; hint = r.hint; }
  return best;
}
function nestedOnce(items, edges, { gapX, gapY }, hint) {
  const PAD = 16, M = new Map(items.map(n => [n.id, n])), kids = id => items.filter(n => n.in === id), size = new Map(items.map(n => [n.id, { w: n.w, h: n.h }])), local = new Map(), pieces = new Map(), cross = new Map();
  const path = id => { const p = []; for (let k = id; k !== undefined; k = M.get(k).in) p.unshift(k); return p; };
  // k: 두 끝의 바깥 항목이 처음 갈라지는 층. up 은 위에, down 은 아래에 놓이는 쪽
  const E = edges.map((e, i) => { const up = path(e.from), down = path(e.to); let k = 0; while (up[k] === down[k] && k < Math.min(up.length, down.length) - 1) k++; return { ...e, i, up, down, k, flip: false, spot: null }; }).filter(e => e.from !== e.to);
  for (const L of new Set(E.map(e => e.up[e.k - 1]))) { // 되돌아가는 선은 뒤집어 놓고 마지막에 되돌립니다.
    const own = E.filter(e => e.up[e.k - 1] === L), state = new Map(), K = kids(L);
    const go = id => { state.set(id, 1); for (const e of own) if (e.up[e.k] === id && !e.flip) { const b = e.down[e.k]; if (state.get(b) === 1) e.flip = true; else if (!state.has(b)) go(b); } state.set(id, 2); };
    for (const n of [...K.filter(q => q.first), ...K.filter(q => !own.some(e => e.down[e.k] === q.id)), ...K]) if (!state.has(n.id)) go(n.id);
  }
  E.forEach(e => { if (e.flip) [e.up, e.down] = [e.down, e.up]; });
  const at = (e, id) => cross.get(`${e.i}|${id}`), piece = (e, L, pts) => pieces.set(`${e.i}|${L}`, pts);
  const lay = L => {
    const K = kids(L); K.forEach(n => { if (kids(n.id).length) lay(n.id); });
    const own = E.filter(e => e.up[e.k - 1] === L), through = L === undefined ? [] : E.flatMap(e => ["up", "down"].flatMap(way => { const j = e[way].indexOf(L); return j >= e.k && j < e[way].length - 1 ? [{ e, way, id: `${way} ${e.i}`, next: e[way][j + 1] }] : []; })); if (hint) through.sort((a, b) => hint.get(`${a.e.i}|${L}`) - hint.get(`${b.e.i}|${L}`));
    const lines = [...own.map(e => ({ from: e.up[e.k], to: e.down[e.k], tag: e.tag, room: e.room, fa: at(e, e.up[e.k]), fb: at(e, e.down[e.k]) })), ...through.map(t => (t.way === "up" ? { from: t.next, to: t.id, room: t.e.room, fa: at(t.e, t.next) } : { from: t.id, to: t.next, room: t.e.room, fb: at(t.e, t.next) }))];
    const on = new Set(lines.flatMap(l => [l.from, l.to])), solo = L === undefined || !lines.length ? [] : K.filter(n => !on.has(n.id));
    const G = layered([...K.filter(n => !solo.includes(n)).map(n => ({ ...n, ...size.get(n.id), rim: n.rim || kids(n.id).length > 0 })), ...through.map(t => ({ id: t.id, w: 14, h: 0, pin: t.way === "up" ? "bottom" : "top" }))], lines, { gapX, gapY, merge: false, apart: true, wrap: L === undefined ? 1200 : 420 });
    K.forEach(n => { const b = G.box.get(n.id); if (b) size.set(n.id, { w: b.w, h: b.h }); }); // 막대는 이어진 선에 맞춰 폭이 바뀝니다.
    let right = G.right, low = G.bottom, x = right + gapX, y = 40, wide = 0; const tall = Math.max(low, 40 + Math.max(0, ...solo.map(n => size.get(n.id).h)));
    for (const n of solo) { // 이어지지 않은 것은 오른쪽에 쌓습니다. 아래에 두면 테두리를 넘는 선이 가로지릅니다.
      const z = size.get(n.id); if (y > 40 && y + z.h > tall) { x += wide + gapX; y = 40; wide = 0; }
      G.box.set(n.id, { x: R(x + (n.pre || 0)), y, ...z }); wide = Math.max(wide, z.w + (n.pre || 0) + (n.extra || 0)); right = Math.max(right, x + wide); low = Math.max(low, y + z.h); y += z.h + gapY;
    }
    let dx = 0, dy = 0;
    if (L !== undefined) {
      const n = M.get(L), left = G.left, tops = through.filter(t => t.way === "down").map(t => ({ t, x: G.box.get(t.id).x + 7 })).sort((a, b) => a.x - b.x); let W = Math.max(n.w, right - left + 2 * PAD + (n.side || 0)), lift = 0;
      for (let t = 0; t < 60; t++, W += 20) { // 위에서 들어오는 선은 이름을 피해 들어옵니다. 자리가 모자라면 폭을 늘립니다.
        W = 2 * Math.ceil(W / 2); dx = R((W - (n.side || 0) - (right - left)) / 2 - left); const mid = (W - (n.side || 0)) / 2, a = n.flush ? -1e9 : mid - n.title / 2 - 10, b = Math.max(mid + n.title / 2, n.flush || 0) + 10;
        tops.forEach(p => { p.to = p.x + dx; p.y = 0; }); const bad = tops.filter(p => p.to > a && p.to < b), L1 = n.flush ? [] : bad.filter(p => p.to < mid), R1 = bad.filter(p => !L1.includes(p)), done = tops.filter(p => !bad.includes(p)).map(p => p.to);
        const move = (list, from, step) => list.forEach((p, i) => { p.to = R(from); while (done.some(q => Math.abs(q - p.to) < 12)) p.to += step; done.push(p.to); p.y = list.length - i; });
        move([...L1].reverse(), a, -14); move(R1, b, 14); lift = 10 * Math.max(L1.length, R1.length); if (done.every(q => q >= 12 && q <= W - 12 - (n.side || 0))) break;
      }
      dy = n.head + lift + (through.some(t => t.way === "down") ? 0 : 8) - 40; const H = 2 * Math.ceil((low + dy + PAD) / 2);
      size.set(L, { w: W, h: H });
      through.forEach((t, i) => {
        const pts = G.lines[own.length + i].map(p => [p[0] + dx, p[1] + dy]);
        if (t.way === "up") { pts.push([pts.at(-1)[0], H]); cross.set(`${t.e.i}|${L}`, pts.at(-1)[0] - W / 2); }
        else { const p = tops.find(q => q.t === t), jog = pts[0][1] - 10 * p.y; pts.unshift([p.to, 0], [p.to, jog], [pts[0][0], jog]); cross.set(`${t.e.i}|${L}`, p.to - W / 2); }
        piece(t.e, L, pts);
      });
    }
    own.forEach((e, i) => { piece(e, L, G.lines[i].map(p => [p[0] + dx, p[1] + dy])); if (G.spots[i]) e.spot = { ...G.spots[i], x: G.spots[i].x + dx, y: G.spots[i].y + dy }; });
    for (const n of K) { const b = G.box.get(n.id); local.set(n.id, { x: b.x + dx, y: b.y + dy }); }
  };
  lay(undefined);
  const box = new Map(), origin = id => (id === undefined ? { x: 0, y: 0 } : box.get(id)), depth = id => path(id).length;
  for (const n of [...items].sort((a, b) => depth(a.id) - depth(b.id))) { const o = origin(n.in), b = local.get(n.id); box.set(n.id, { x: o.x + b.x, y: o.y + b.y, ...size.get(n.id) }); }
  const lines = edges.map(() => null), spots = edges.map(() => null);
  for (const e of E) {
    const real = L => { const o = origin(L); return pieces.get(`${e.i}|${L}`).map(p => [p[0] + o.x, p[1] + o.y]); };
    let pts = simplify([...e.up.slice(e.k, -1).reverse().flatMap(real), ...real(e.up[e.k - 1]), ...e.down.slice(e.k, -1).flatMap(real)]); if (e.spot) { const o = origin(e.up[e.k - 1]); spots[e.i] = { ...e.spot, x: e.spot.x + o.x, y: e.spot.y + o.y }; }
    pts = straighten(pts, spots[e.i]); if (e.flip) pts.reverse(); lines[e.i] = pts;
  }
  // 다음 번에는 테두리를 넘는 선을 바깥에서 오는 순서대로 놓습니다. 바깥층에서 반대쪽 끝이 있는 자리로 잽니다.
  const S = lines.map(l => segments(l || [])), far = new Map(); let tangle = 0; for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) tangle += S[i].filter(p => S[j].some(q => cut(p[0], p[1], q[0], q[1]))).length;
  for (const e of E) for (const way of ["up", "down"]) for (let j = e.k; j < e[way].length - 1; j++) { const pts = lines[e.i], other = (way === "up") !== e.flip ? pts.at(-1) : pts[0], b = box.get(e[way][j]), p = pts.filter(q => q[1] < b.y || q[1] > b.y + b.h); far.set(`${e.i}|${e[way][j]}`, p.length ? avg([...p.map(q => q[0]), other[0]]) : other[0]); }
  return { box, lines, spots, tangle, hint: far, order: [...box.keys()] }; // order: 바깥 항목이 먼저 오는 순서
}
const tagOf = text => (text ? { w: textWidth(text) + 14, h: LABEL_H } : undefined), beside = (spot, text) => (spot ? [R(spot.x + 9 + textWidth(text) / 2), R(spot.y)] : null); // 선 오른쪽의 글자 자리

// 8px 이하로 살짝 어긋난 곳은 가운데 쪽 세로선을 옮겨 곧게 폅니다. 글자 자리도 함께 옮깁니다.
function straighten(pts, spot) {
  for (let k = 1; k + 2 < pts.length; k++) {
    const [p, a, b, q] = pts.slice(k - 1, k + 3), dx = b[0] - a[0]; if (a[1] !== b[1] || p[0] !== a[0] || b[0] !== q[0] || !dx || Math.abs(dx) > 8) continue;
    const [u, v, to] = k > 1 ? [p, a, b[0]] : k + 3 < pts.length ? [b, q, a[0]] : []; if (!u) continue;
    if (spot && spot.x === u[0] && spot.y > Math.min(u[1], v[1]) && spot.y < Math.max(u[1], v[1])) spot.x = to;
    u[0] = v[0] = to; return straighten(simplify(pts), spot);
  }
  return pts;
}

const guardText = g => `[ ${g} ]`;
// 라벨 자리가 없으면 간격을 넓혀 다시 배치합니다.
function tryGaps(make) { let best = null; for (const k of [1, 1.35, 1.8, 2.4, 3.2]) { const r = make(k); if (!best || r.worst < best.worst) best = r; if (!r.worst) break; } return best.g; }

// 레인을 적지 않은 노드는 앞 노드와, 앞이 없으면 뒤 노드와 같은 레인에 둡니다.
function lanesOf(g) {
  const at = new Map((g.lanes || []).map((l, i) => [l.id, i])), lane = new Map(g.nodes.filter(n => at.has(n.lane)).map(n => [n.id, at.get(n.lane)]));
  for (const [a, b] of [["from", "to"], ["to", "from"]]) for (let t = 0; t < g.nodes.length; t++) for (const f of g.flows) if (lane.has(f[a]) && !lane.has(f[b])) lane.set(f[b], lane.get(f[a]));
  return id => lane.get(id) || 0;
}
const rim = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]]; // 테두리
function activity(g) {
  const lanes = g.lanes && g.lanes.length ? g.lanes : null, across = Boolean(lanes && g.lane_direction === "horizontal"), laneOf = lanesOf(g);
  // 흐름이 위에서 아래로 간다고 보고 잰 크기. 가로 스윔레인은 배치한 뒤 가로와 세로를 바꿉니다.
  const size = n => {
    const t = textWidth(n.name || "");
    if (["start", "end", "flowend"].includes(n.kind)) return { w: 26, h: 26 };
    if (n.kind === "merge") return { w: 26, h: 26, diamond: true };
    if (n.kind === "decision") return across ? { w: 26, h: 2 * (t + 14), extra: 18, diamond: true } : { w: 26, h: 26, extra: t + 14, diamond: true };
    if (n.kind === "fork" || n.kind === "join") return { w: 80, h: 6, bar: true };
    const w = Math.max(100, t + (n.kind === "send" || n.kind === "receive" ? 60 : 34)), h = n.kind === "sub" ? 40 : 26; return across ? { w: h, h: w } : { w, h };
  };
  const turn = p => (across ? [p[1], p[0]] : p);
  return tryGaps(k => {
    const L = layered(g.nodes.map(n => ({ id: n.id, lane: laneOf(n.id), ...size(n) })), g.flows, { gapX: (across ? 48 : 34) * k, gapY: 44 * k, merge: true, ...(lanes ? { lanePad: R(18 * k), lanes: lanes.map(l => Math.max(across ? 70 : 140, textWidth(l.name) + 30)) } : {}) });
    const nodes = g.nodes.map(n => {
      const c = L.box.get(n.id), b = across ? { x: c.y, y: c.x, w: c.h, h: c.w } : c;
      if (n.kind !== "decision") return { ...n, ...b };
      if (across) { b.x += b.w / 2 - 13; b.w = 26; }
      return { ...n, ...b, text: { x: across ? b.x + 19 : b.x + b.w + 3, y: across ? b.y + b.h + 2 : b.y - 6, w: textWidth(n.name) + 6, h: 15 } };
    });
    const areas = lanes ? L.bounds.map(([a, b], i) => ({ name: lanes[i].name, ...(across ? { x: 20, y: a, w: L.end + 10, h: b - a } : { x: a, y: 20, w: b - a, h: L.end + 10 }) })) : null;
    const lines = L.lines.map(l => l && l.map(turn)), wants = g.flows.flatMap((f, i) => (f.guard && lines[i] ? [{ line: i, text: guardText(f.guard), from: "start" }] : []));
    const { out, worst } = placeLabels(wants, [...lines.map(l => l || []), ...(areas || []).map(rim)], [...nodes, ...nodes.filter(n => n.text).map(n => n.text)]);
    return { worst, g: { ...g, nodes, ...(areas ? { lanes: areas, across } : {}), flows: g.flows.map((f, i) => ({ ...f, points: lines[i] || [], label: out[wants.findIndex(w => w.line === i)] || null })) } };
  });
}

const PACK = ["package", "subsystem", "object"];
// 선이 도형을 벗어나는 점
function exit(pts, b) {
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1], [qx, qy] = pts[i]; if (qx > b.x && qx < b.x + b.w && qy > b.y && qy < b.y + b.h) continue;
    return { at: px === qx ? [px, qy > py ? b.y + b.h : b.y] : [qx > px ? b.x + b.w : b.x, py], rest: pts.slice(i) };
  }
  return { at: pts[0], rest: [] };
}
function middle(pts) { // 선의 길이로 잰 가운데
  const S = segments(pts), half = S.reduce((s, [p, q]) => s + Math.hypot(q[0] - p[0], q[1] - p[1]), 0) / 2; let run = 0;
  for (const [p, q] of S) { const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (run + len >= half) { const t = (half - run) / len; return { p: [R(p[0] + (q[0] - p[0]) * t), R(p[1] + (q[1] - p[1]) * t)], flat: p[1] === q[1] }; } run += len; }
  return { p: pts[0], flat: false };
}
// ── 포트와 내부 구성 요소 ── 클래스와 컴포넌트가 함께 씁니다.
const PART = 40, isWire = r => r.type === "connector";
function innards(list, rel, foot = 0) { // foot: 구성 요소를 돌아가는 선의 이름이 들어갈 높이
  const partText = p => `${p.name}${p.type ? ": " + p.type : ""}`, owner = new Map(list.flatMap(c => [...(c.ports || []), ...(c.parts || [])].map(p => [p.id, c.id])));
  const inside = c => rel.filter(r => isWire(r) && owner.get(r.from) === c.id && owner.get(r.to) === c.id), order = c => new Map((c.parts || []).map((p, i) => [p.id, i])), partW = p => Math.max(90, textWidth(partText(p)) + 24);
  const gapOf = c => Math.max(60, ...inside(c).map(r => textWidth(r.label || "") + 24)); // 사이에 연결선 이름이 들어갈 폭
  const detour = c => { const o = order(c); return inside(c).filter(r => Math.abs(o.get(r.from) - o.get(r.to)) > 1); };
  const free = c => (c.ports || []).filter(p => !rel.some(r => r.from === p.id || r.to === p.id)), footOf = c => (detour(c).some(r => r.label) ? foot : 0);
  return {
    owner, inside,
    width: c => (c.parts || []).reduce((s, p) => s + partW(p), 0) + gapOf(c) * Math.max(0, (c.parts || []).length - 1) + 40,
    height: c => ((c.parts || []).length ? PART + 34 + 14 * detour(c).length + footOf(c) : 0),
    loose: c => Math.max(0, ...free(c).map(p => textWidth(p.name) + 14)), // 이어지지 않은 포트의 이름이 들어갈 폭
    tall: c => 26 * free(c).length + 14, // 이어지지 않은 포트를 오른쪽 변에 늘어놓을 높이
    // 상자 b 의 아래쪽에 구성 요소를 놓고, 그것끼리 잇는 선을 lines 에 적습니다.
    parts(c, b, lines) {
      const parts = c.parts || [], deep = 14 * detour(c).length + footOf(c); let x = b.x + (b.w - parts.reduce((s, p) => s + partW(p), 0) - gapOf(c) * Math.max(0, parts.length - 1)) / 2;
      const P = parts.map(p => { const q = { ...p, text: partText(p), x: R(x), y: b.y + b.h - PART - 14 - deep, w: partW(p), h: PART }; x += q.w + gapOf(c); return q; }), o = order(c); let low = 0;
      for (const r of inside(c)) {
        const [p, q] = [r.from, r.to].map(id => P[o.get(id)]), mid = q0 => q0.y + PART / 2, right = p.x < q.x, i = rel.indexOf(r);
        lines[i] = Math.abs(o.get(r.from) - o.get(r.to)) === 1 ? [[right ? p.x + p.w : p.x, mid(p)], [right ? q.x : q.x + q.w, mid(q)]] : [[p.x + p.w / 2, p.y + PART], [p.x + p.w / 2, p.y + PART + 12 * ++low], [q.x + q.w / 2, p.y + PART + 12 * low], [q.x + q.w / 2, q.y + PART]];
        lines[i] = lines[i].map(z => z.map(R));
      }
      return { ...c, ...b, ...(parts.length ? { parts: P } : {}) };
    },
    // 포트는 연결선이 도형을 벗어나는 자리에 둡니다. segs: 이름이 피해야 할 다른 선. 포트와 이름의 자리를 돌려줍니다.
    ports(cls, box, lines, segs) {
      const ports = new Map(), put = (id, [x, y]) => ports.set(id, { x: R(x) - 7, y: R(y) - 7, w: 15, h: 15 });
      rel.forEach((r, i) => {
        if (!isWire(r) || owner.get(r.from) === owner.get(r.to) || !lines[i]) return;
        const a = exit(lines[i], box.get(owner.get(r.from))), b = exit([a.at, ...a.rest].reverse(), box.get(owner.get(r.to))); put(r.from, a.at); put(r.to, b.at); lines[i] = simplify([b.at, ...b.rest].reverse());
      });
      for (const c of cls) if (c.ports) { let n = 0; c.ports = c.ports.map(p => { if (!ports.has(p.id)) put(p.id, [c.x + c.w, c.y + 22 + 26 * n++]); return { ...p, ...ports.get(p.id) }; }); }
      const P = cls.flatMap(c => c.ports || []), S = segs();
      const names = P.map(p => {
        const w = textWidth(p.name), c = cls.find(q => q.id === owner.get(p.id)), side = p.y + 7 > c.y && p.y + 7 < c.y + c.h, y = side ? p.y - 14 : p.y + 7 === c.y ? p.y - 8 : p.y + 9;
        const at = [p.x + 18, p.x - w - 3].map(x => ({ x, y, w, h: LABEL_H })), bad = r => S.filter(s => crosses(s[0], s[1], r)).length + cls.filter(q => hit(r, q)).length; return bad(at[1]) < bad(at[0]) ? at[1] : at[0];
      });
      P.forEach((p, i) => { p.nameAt = [names[i].x + names[i].w / 2, names[i].y + LABEL_H / 2]; });
      return { P, names };
    }
  };
}
function classes(g) {
  const full = g.detail !== "overview", rel = g.relations || [], up = r => r.type === "generalization" || r.type === "realization", wire = isWire, inn = innards(g.classes, rel), owner = inn.owner;
  const sig = o => `+${o.name}(${o.params || ""})${o.returns ? ": " + o.returns : ""}`, attr = a => `+${a.name}${a.type ? ": " + a.type : ""}`;
  const items = g.classes.map(c => {
    const at = !full ? [] : c.kind === "enum" ? (c.literals || []).map(name => ({ name })) : c.attributes || [], op = full ? c.operations || [] : [], parts = c.parts || [], known = new Set(at.map(a => a.name)), more = at.length ? parts.filter(p => !known.has(p.name)) : [];
    return { id: c.id, extra: inn.loose(c), w: Math.max(110, textWidth(c.name) + 40, parts.length ? inn.width(c) : 0, 40 * ((c.ports || []).length + 1), ...[...at, ...more].map(a => textWidth(attr(a)) + 16), ...op.map(o => textWidth(sig(o)) + 16)),
      h: PACK.includes(c.kind) ? 50 : (c.kind === undefined || c.kind === "class" ? 26 : 38) + (full ? 16 + 13 * (at.length + more.length + op.length) : 0) + inn.height(c) };
  });
  // 연관 클래스는 연관의 시작 쪽 바로 아래층에 놓이도록 보이지 않는 선을 하나 더 넣습니다.
  const vias = rel.map((r, i) => ({ r, i })).filter(x => x.r.via), ends = r => (wire(r) ? { from: owner.get(r.from), to: owner.get(r.to) } : up(r) ? { from: r.to, to: r.from } : r);
  return tryGaps(k => {
    // 상위 클래스가 위로 오도록 상속·실현은 방향을 뒤집어 배치합니다.
    const { box, lines: all } = layered(items, [...rel.map(ends), ...vias.map(x => ({ from: x.r.from, to: x.r.via }))].map(({ from, to }) => ({ from, to })), { gapX: 40 * k, gapY: 60 * k, merge: false }), lines = all.slice(0, rel.length);
    lines.forEach((l, i) => { if (l && up(rel[i])) l.reverse(); });
    const cls = g.classes.map(c => inn.parts(c, box.get(c.id), lines));
    let via;
    const { P, names } = inn.ports(cls, box, lines, () => {
      via = new Map(vias.map(x => { const b = box.get(x.r.via), m = middle(lines[x.i]), c = [R(b.x + b.w / 2), R(b.y + b.h / 2)]; return [x.i, m.flat ? [m.p, [m.p[0], m.p[1] + 14], [c[0], m.p[1] + 14], c] : [m.p, [c[0], m.p[1]], c]]; }));
      return [...lines, ...via.values()].flatMap(l => segments(l || []));
    });
    const wants = [];
    rel.forEach((r, i) => { if (!lines[i] || up(r) || r.type === "dependency") return; if (r.label) wants.push({ line: i, key: "label", text: wire(r) || r.type === "link" ? r.label : `-${r.label}`, from: wire(r) || r.type === "link" ? "mid" : "end" }); if (r.multiplicity) wants.push({ line: i, key: "mult", text: r.multiplicity, from: "end" }); });
    const solid = cls.filter(c => !inn.inside(c).length);
    const { out, worst } = placeLabels(wants, [...lines.map(l => l || []), ...via.values()], [...solid, ...cls.flatMap(c => c.parts || []), ...P, ...names]), at = (i, key) => out[wants.findIndex(w => w.line === i && w.key === key)] || null;
    return { worst, g: { ...g, classes: cls, relations: rel.map((r, i) => ({ ...r, points: lines[i] || [], labelAt: at(i, "label"), multAt: at(i, "mult"), ...(via.has(i) ? { viaPoints: via.get(i) } : {}) })) } };
  });
}

// 컴포넌트와 배치
function structure(g) {
  const rel = g.relations || [], inn = innards(g.elements, rel, 14), up = r => r.type === "realization", port = new Map(g.elements.flatMap(c => (c.ports || []).map(p => [p.id, p.name])));
  const full = e => (e.kind.endsWith("_instance") && e.classifier ? `${e.name}: ${e.classifier}` : e.name), roomOf = r => (isWire(r) ? Math.max(26, ...[r.from, r.to].map(id => textWidth(port.get(id) || "") + 32)) : 0);
  const SIZE = { component: [100, 45, 50], component_instance: [110, 45, 50], artifact: [100, 40, 30], interface: [100, 40, 30], package: [110, 50, 40], node: [110, 60, 40], node_instance: [110, 60, 40] };
  const items = g.elements.map(e => {
    const [w, h, pad] = SIZE[e.kind], t = R(textWidth(full(e)) * 1.1), wired = rel.filter(r => isWire(r) && (inn.owner.get(r.from) === e.id) !== (inn.owner.get(r.to) === e.id)); // 이름은 굵은 글씨입니다.
    return { id: e.id, in: e.in, w: Math.max(w, t + pad, (e.parts || []).length ? inn.width(e) : 0, 1.2 * wired.reduce((s, r) => s + roomOf(r), 0)), h: Math.max(h + inn.height(e), inn.tall(e)), extra: inn.loose(e), rim: (e.parts || []).length > 0, title: t, head: 40, side: e.kind.startsWith("node") ? 10 : 0 };
  });
  const ends = r => (isWire(r) ? { from: inn.owner.get(r.from), to: inn.owner.get(r.to) } : up(r) ? { from: r.to, to: r.from } : { from: r.from, to: r.to });
  const { box, lines, spots, order } = nested(items, rel.map(r => ({ ...ends(r), tag: tagOf(r.label), room: roomOf(r) })), { gapX: 40, gapY: 34 }), at = new Map(g.elements.map(e => [e.id, e]));
  lines.forEach((l, i) => { if (l && up(rel[i])) l.reverse(); });
  const list = order.map(id => { const e = at.get(id); return { ...inn.parts(e, box.get(id), lines), text: full(e) }; }), { P, names } = inn.ports(list, box, lines, () => lines.flatMap(l => segments(l || [])));
  const wants = rel.flatMap((r, i) => (r.label && !spots[i] && lines[i] ? [{ line: i, text: r.label, from: "mid" }] : [])), { out } = placeLabels(wants, lines.map(l => l || []), [...list.flatMap(c => c.parts || []), ...P, ...names]); // 구성 요소끼리 잇는 선의 이름
  return { ...g, elements: list, relations: rel.map((r, i) => ({ ...r, points: lines[i] || [], labelAt: spots[i] ? beside(spots[i], r.label) : out[wants.findIndex(w => w.line === i)] || null })) };
}

// StarUML 이 전이 옆에 쓰는 글자
const transitionText = t => [t.event, t.guard && guardText(t.guard), t.effect && `/ ${t.effect}`].filter(Boolean).join(" ");
const actionsOf = s => ["entry", "do", "exit"].filter(k => s[k]).map(k => `${k}/${s[k]}`);
function state(g) {
  const LOOP = 18, loops = id => g.transitions.filter(t => t.from === t.to && t.from === id);
  const items = g.states.map(s => {
    const kind = s.kind || "state", base = { id: s.id, in: s.in, title: 0, head: 30 };
    if (kind === "start") return { ...base, w: 20, h: 20, first: true };
    if (["end", "flowend", "history", "deep_history"].includes(kind)) return { ...base, w: 26, h: 26, join: true };
    if (kind === "choice" || kind === "junction") return { ...base, w: 16, h: 16, diamond: true, join: true };
    if (kind === "fork" || kind === "join") return { ...base, w: Math.max(80, 100 * (Math.max(...["from", "to"].map(k => g.transitions.filter(t => t[k] === s.id).length)) - 1)), h: 6, bar: true };
    const act = actionsOf(s), t = textWidth(s.name), own = loops(s.id), flush = act.length ? Math.max(...act.map(textWidth)) + 14 : 0, low = kind === "submachine" ? 56 : 40;
    return { ...base, w: Math.max(80, t + 30, flush + 6), h: Math.max(low, low - 6 + 13 * act.length, 26 * own.length + 14), title: t, flush, head: 30 + 13 * act.length + (act.length ? 4 : 0), extra: own.length ? LOOP + 16 + Math.max(...own.map(x => textWidth(transitionText(x)))) : 0 };
  });
  const { box, lines, spots, order } = nested(items, g.transitions.map(t => ({ from: t.from, to: t.to, tag: t.from === t.to ? undefined : tagOf(transitionText(t)) })), { gapX: 36, gapY: 30 }), at = new Map(g.states.map(s => [s.id, s]));
  return { ...g, states: order.map(id => ({ ...at.get(id), ...box.get(id) })), transitions: g.transitions.map((t, i) => {
    const text = transitionText(t); if (t.from !== t.to) return { ...t, text, points: lines[i], label: beside(spots[i], text) };
    const own = loops(t.from), b = box.get(t.from), x = b.x + b.w, y = R(b.y + b.h / 2 + 26 * (own.indexOf(t) - (own.length - 1) / 2)); // 자기 전이는 오른쪽에 고리로 그립니다. 테두리에서 시작하지 않으면 StarUML 이 제 모양으로 바꿉니다.
    return { ...t, text, points: [[x, y - 8], [x + LOOP, y - 8], [x + LOOP, y + 8], [x, y + 8]], label: text ? [R(x + LOOP + 9 + textWidth(text) / 2), y] : null };
  }) };
}

// ── 협력 ── 같은 두 참여자의 메시지를 링크 하나에 모으고, 메시지마다 화살표와 글자를 한 줄씩 놓습니다.
const ARROW = 40, ROW = 16;
const talkText = (m, i) => `${i + 1}${m.loop ? ` *[${m.loop}]` : ""}${m.branch ? ` [${m.branch}]` : ""} : ${(m.caption || m.text).replace(/\(\s*\)$/, "")}${m.type === "request" || m.type === "return" ? "" : `(${(!m.caption && m.args) || ""})`}`;
function collaboration(g) {
  const at = new Map(g.participants.map((p, i) => [p.id, i])), links = [];
  const M = g.messages.map((m, i) => { const text = talkText(m, i), mark = STEREO[m.type]; return { i, a: at.get(m.from), b: at.get(m.to), text, mark, w: ARROW + 6 + textWidth(text) + (mark ? 8 + textWidth(mark) : 0) }; });
  for (const m of M) { const a = Math.min(m.a, m.b), b = Math.max(m.a, m.b); let l = links.find(x => x.a === a && x.b === b); if (!l) links.push(l = { a, b, list: [] }); l.list.push(m); }
  const own = i => links.find(l => l.a === i && l.b === i), widest = l => Math.max(...l.list.map(m => m.w)), forth = l => l.list.filter(m => m.a === l.a), back = l => l.list.filter(m => m.a !== l.a);
  // 왼쪽에서 오른쪽으로 놓습니다. 위에서 아래로 잰 뒤 가로와 세로를 바꿉니다.
  const P = g.participants.map((p, i) => { const actor = p.kind === "actor", s = own(i), w = actor ? Math.max(40, textWidth(`: ${p.name}`) + 8) : Math.max(70, textWidth(p.name) + 30), h = actor ? 76 : Math.max(40, 12 * links.filter(l => l.a === i || l.b === i).length + 10); return { ...p, w, h, cell: Math.max(w, s ? widest(s) + 8 : 0), over: s ? 24 + ROW * s.list.length : 0 }; });
  const pairs = links.filter(l => l.a !== l.b), G = layered(P.map(p => ({ id: p.id, w: p.h, h: p.cell, pre: p.over })), pairs.map(l => ({ from: P[l.a].id, to: P[l.b].id, tag: { pre: ROW * forth(l).length + 5, w: ROW * back(l).length + 5, h: widest(l) + 12 } })), { gapX: 26, gapY: 40, merge: false, apart: true, wrap: 700 });
  P.forEach(p => { const b = G.box.get(p.id); p.x = R(b.y + (b.h - p.w) / 2); p.y = b.x; });
  const messages = g.messages.map(m => ({ ...m }));
  const put = (list, x, y) => list.forEach((m, k) => { const cy = R(y + ROW * k + ROW / 2), tx = x + ARROW + 6; Object.assign(messages[m.i], { arrow: [R(x + ARROW / 2), cy], shown: m.text, label: [R(tx + textWidth(m.text) / 2), cy], ...(m.mark ? { stereo: [R(tx + textWidth(m.text) + 8 + textWidth(m.mark) / 2), cy] } : {}) }); });
  const out = links.map(l => {
    const a = P[l.a], b = P[l.b], done = points => ({ from: a.id, to: b.id, points, messages: l.list.map(m => m.i) });
    if (l.a === l.b) { const c = R(a.x + a.w / 2), top = a.y - 18; put(l.list, R(c - widest(l) / 2), top - 5 - ROW * l.list.length); return done([[c - 14, a.y + 8], [c - 14, a.y - 3], [c - 14, top], [c + 14, top], [c + 14, a.y - 3], [c + 14, a.y + 8]]); }
    const k = pairs.indexOf(l), spot = G.spots[k], line = straighten(G.lines[k], spot), Y = spot.x, x0 = R(spot.y - widest(l) / 2), x1 = x0 + widest(l), pts = line.map(p => [p[1], p[0]]);
    put(forth(l), x0, Y - 4 - ROW * forth(l).length); put(back(l), x0, Y + 4);
    pts.splice(-1, 0, [b.x - 3, pts.at(-1)[1]]); pts.splice(1, 0, [a.x + a.w + 3, pts[0][1]]); // 양 끝은 StarUML 이 도형 가운데 쪽으로 기울이므로 도형 바로 앞에 점을 하나씩 더 둡니다.
    // 화살표는 가운데 구간에 붙습니다. 글자 자리가 가운데 구간이 되도록 앞뒤의 점 수를 맞춥니다.
    const s = pts.findIndex((p, i) => i + 1 < pts.length && p[1] === Y && pts[i + 1][1] === Y && p[0] <= x0 && pts[i + 1][0] >= x1), lack = pts.length - 2 * (s + 1), few = n => Array.from({ length: Math.max(0, n) }, (_, i) => i + 1);
    pts.splice(s + 1, 0, ...few(lack).map(i => [x0 - 1 - 2 * (few(lack).length - i), Y]), ...few(-1 - lack).map(i => [x1 - 1 + 2 * i, Y]));
    return done(pts);
  });
  const right = Math.max(...P.map(p => p.x + p.w), ...out.flatMap(l => l.points.map(p => p[0])), ...M.map(m => messages[m.i].arrow[0] - ARROW / 2 + m.w)), bottom = Math.max(...P.map(p => p.y + p.h), ...out.flatMap(l => l.points.map(p => p[1])), ...messages.map(m => m.arrow[1] + ROW / 2));
  return { ...g, participants: P.map(({ cell, over, ...p }) => p), messages, links: out, ...(g.frame ? { outline: { x: 12, y: 12, w: R(Math.max(right + 10, textWidth(g.frame) + 80)), h: R(bottom + 10) } } : {}) };
}

function usecase(g) {
  const links = g.links || [], isActor = new Set(g.actors.map(a => a.id)), pairs = id => links.filter(l => l.from === id || l.to === id).map(l => (l.from === id ? l.to : l.from));
  const sub = new Set(links.flatMap(l => (l.type === "include" ? [l.to] : l.type === "extend" ? [l.from] : [])));
  let side = new Map(g.actors.map(a => [a.id, a.side === "right" ? "right" : "left"]));
  const col = new Map(g.usecases.map(u => [u.id, sub.has(u.id) && !pairs(u.id).some(p => side.get(p) === "left") ? 2 : 1]));
  const two = [...col.values()].includes(2);
  // 오른쪽 액터의 선이 가운데 유스케이스를 가로지르면 왼쪽으로 옮깁니다.
  if (two) side = new Map([...side].map(([id, s]) => [id, s === "right" && pairs(id).some(p => col.get(p) === 1) ? "left" : s]));
  const rankOf = new Map(g.actors.map((a, i) => [a.id, i])), first = u => Math.min(99, ...pairs(u.id).filter(p => isActor.has(p)).map(p => rankOf.get(p)));
  const c1 = g.usecases.filter(u => col.get(u.id) === 1).map((u, i) => ({ u, i })).sort((a, b) => first(a.u) - first(b.u) || a.i - b.i).map(x => x.u), c2 = g.usecases.filter(u => col.get(u.id) === 2);
  const wide = list => Math.max(120, ...list.map(u => textWidth(u.name) + 50));
  return tryGaps(k => {
    const H = 46, gap = 40 * k, ext = () => [H / 2, H / 2], y = new Map();
    c1.forEach((u, i) => y.set(u.id, 70 + i * (H + gap)));
    const want = u => { const m = pairs(u.id).filter(p => y.has(p)).map(p => y.get(p)); return m.length ? avg(m) : 70; };
    const s2 = [...c2].sort((a, b) => want(a) - want(b)); place(s2, s2.map(want), gap, ext).forEach((v, i) => y.set(s2[i].id, v));
    const x1 = 240, w1 = wide(c1), x2 = x1 + w1 + 150 * k, w2 = c2.length ? wide(c2) : 0, xr = (c2.length ? x2 + w2 : x1 + w1) + 130;
    for (const s of ["left", "right"]) {
      const list = g.actors.filter(a => side.get(a.id) === s), wy = a => { const m = pairs(a.id).filter(p => y.has(p)).map(p => y.get(p)); return m.length ? avg(m) : 70; };
      list.sort((a, b) => wy(a) - wy(b)); place(list, list.map(wy), 24, () => [30, 44]).forEach((v, i) => y.set(list[i].id, v));
    }
    const lift = Math.max(0, 60 - Math.min(...y.values())); y.forEach((v, id) => y.set(id, R(v + lift)));
    const boxes = new Map([...g.usecases.map(u => { const two2 = col.get(u.id) === 2; return [u.id, { x: two2 ? R(x2) : x1, y: y.get(u.id) - H / 2, w: two2 ? w2 : w1, h: H }]; }),
      ...g.actors.map(a => { const w = Math.max(36, textWidth(a.name)); return [a.id, { x: R((side.get(a.id) === "left" ? 80 : xr) - w / 2), y: y.get(a.id) - 28, w, h: 58 }]; })]);
    if (g.boundary) boxes.forEach(b => { b.y += 20; });
    let bracket = 0;
    const lines = links.map(l => {
      const a = boxes.get(l.from), b = boxes.get(l.to), ay = a.y + a.h / 2, by = b.y + b.h / 2, ua = !isActor.has(l.from), ub = !isActor.has(l.to);
      if (a.x === b.x || (!ua && !ub)) { // 같은 열끼리는 옆으로 돌아가서 다른 도형을 피함
        if (Math.abs(ay - by) <= H + gap + 1 && ua) return [[a.x + a.w / 2, ay], [b.x + b.w / 2, by]];
        const x = Math.max(a.x + a.w, b.x + b.w) + 24 + 14 * bracket++; return [[a.x + a.w - 8, ay], [x, ay], [x, by], [b.x + b.w - 8, by]];
      }
      const right = a.x < b.x, port = (r, uc, toRight) => (uc ? (toRight ? r.x + r.w - 6 : r.x + 6) : r.x + r.w / 2);
      return [[port(a, ua, right), ay], [port(b, ub, !right), by]];
    }).map(p => p.map(c => c.map(R)));
    const wants = links.flatMap((l, i) => (l.type === "include" || l.type === "extend" ? [{ line: i, text: `<<${l.type}>>`, from: "mid" }] : []));
    let edge = null;
    if (g.boundary) { // 유스케이스끼리 잇는 선까지 안에 들어가게 감쌉니다. 이름은 오른쪽 위에 나옵니다.
      const U = g.usecases.map(u => boxes.get(u.id)), T = lines.filter((_, i) => !isActor.has(links[i].from) && !isActor.has(links[i].to)).flat(), x = Math.min(...U.map(b => b.x)) - 26, y0 = Math.min(...U.map(b => b.y)) - 36;
      edge = { name: g.boundary, x: R(x), y: R(y0), w: R(Math.max(textWidth(g.boundary) + 24, Math.max(...U.map(b => b.x + b.w), ...T.map(p => p[0])) + 26 - x)), h: R(Math.max(...U.map(b => b.y + b.h), ...T.map(p => p[1])) + 26 - y0) };
    }
    const { out, worst } = placeLabels(wants, [...lines, ...(edge ? [rim(edge)] : [])], [...boxes.values(), ...(edge ? [{ x: edge.x, y: edge.y, w: edge.w, h: 24 }] : [])]);
    return { worst, g: { ...g, ...(edge ? { boundary: edge } : {}), actors: g.actors.map(a => ({ ...a, ...boxes.get(a.id) })), usecases: g.usecases.map(u => ({ ...u, ...boxes.get(u.id) })), links: links.map((l, i) => ({ ...l, points: lines[i], label: out[wants.findIndex(w => w.line === i)] || null })) } };
  });
}

const STEREO = { create: "<<create>>", destroy: "<<destroy>>" };
// 세로 간격(픽셀). BAR 는 StarUML 이 허용하는 가장 짧은 활성 막대이고 엔진의 값과 같습니다.
const STEP = 30, BAR = 28, HEAD = 52, NAME_MAX = 252; // HEAD: 꼬리표와 조건 글자. StarUML 이 조건을 언제나 상자 위에서 34픽셀 아래에 씁니다.
// 이름과 합쳐 width 를 넘는 인자는 앞의 것만 남깁니다.
function fewer(name, args, width) {
  if (!args || textWidth(`${name}(${args})`) <= width) return args;
  const all = args.split(/,\s*/), keep = []; for (const a of all) { if (textWidth(`${name}(${[...keep, a, "…"].join(", ")})`) > width) break; keep.push(a); }
  return [...keep, "…"].join(", ");
}
function sequence(g) {
  const named = (m, i) => `${i + 1} : ${(m.caption || m.text).replace(/\(\s*\)$/, "")}`, short = g.messages.map((m, i) => (m.caption ? "" : fewer(named(m, i), m.args, NAME_MAX)));
  const label = (m, i) => `${named(m, i)}${m.type === "request" || m.type === "return" ? "" : `(${short[i] || ""})`}`; // StarUML 은 호출에 언제나 괄호를 붙입니다.
  const P = g.participants.map(p => ({ w: Math.max(90, textWidth(p.name) + 30), x: 0 })), at = new Map(g.participants.map((p, i) => [p.id, i]));
  P.forEach((p, i) => { p.x = i ? P[i - 1].x + Math.max(130, (P[i - 1].w + p.w) / 2 + 30) : 40 + p.w / 2; });
  // 라벨은 이웃한 두 생명선 사이에만 둡니다. 여러 생명선을 건너는 메시지도 글자가 점선에 걸리지 않습니다.
  const M = g.messages.map((m, i) => { const a = at.get(m.from), b = at.get(m.to); return { a, b, lo: Math.min(a, b), hi: Math.max(a, b), mark: STEREO[m.type], need: Math.max(textWidth(label(m, i)), textWidth(STEREO[m.type] || "")) + (a === b ? 62 : 34) }; });
  const push = (k, lack) => { if (lack > 0) for (; k < P.length; k++) P[k].x += lack; };
  for (const m of [...M].sort((p, q) => p.hi - p.lo - (q.hi - q.lo))) {
    if (m.a === m.b) { if (m.a + 1 < P.length) push(m.a + 1, m.need - (P[m.a + 1].x - P[m.a].x)); m.gap = m.a; continue; }
    let g0 = -1; for (let k = m.lo; k < m.hi; k++) if (P[k + 1].x - P[k].x >= m.need && (g0 < 0 || Math.abs(k - m.a) < Math.abs(g0 - m.a))) g0 = k;
    if (g0 < 0) { g0 = m.a < m.b ? m.a : m.a - 1; push(g0 + 1, m.need - (P[g0 + 1].x - P[g0].x)); }
    m.gap = g0;
  }
  // 조건·반복 상자. 조건 글자는 상자 왼쪽 끝과 첫 생명선 사이에 두어 점선에 가리지 않게 합니다.
  const F = framesOf(g).map(f => { const [a, b] = span(f).map(n => n - 1), K = M.slice(a, b + 1); return { type: f.type, a, b, ops: f.operands.map(o => ({ guard: o.guard, a: o.first - 1, b: o.last - 1 })), lo: Math.min(...K.map(m => m.lo)), hi: Math.max(...K.map(m => m.hi)), K }; });
  for (let k = F.length - 1; k >= 0; k--) {
    const f = F[k], inner = F.slice(k + 1).filter(x => x.a >= f.a && x.b <= f.b);
    f.left = Math.max(64, ...f.ops.map(o => textWidth(`[${o.guard}]`) + 36), ...inner.filter(x => x.lo === f.lo).map(x => x.left + 12));
    f.right = Math.max(26, ...f.K.filter(m => m.a === m.b && m.a === f.hi).map(m => m.need - 10), ...inner.filter(x => x.hi === f.hi).map(x => x.right + 12));
  }
  for (const f of F) { push(f.lo, f.left + 18 - (P[f.lo].x - (f.lo ? P[f.lo - 1].x : 0))); if (f.hi + 1 < P.length) push(f.hi + 1, f.right + 18 - (P[f.hi + 1].x - P[f.hi].x)); }
  // 자리가 남으면 줄였던 인자를 되살립니다. 그래도 줄인 것은 전체를 설명란에 남깁니다.
  g.messages.forEach((m, i) => { const k = M[i]; if (m.args && !m.caption && short[i] !== m.args) short[i] = fewer(named(m, i), m.args, Math.max(NAME_MAX, k.a === k.b ? 0 : P[k.gap + 1].x - P[k.gap].x - 34)); });
  let top = 122, clear = 100; // 다음 메시지를 그을 높이, 상자나 칸을 열 수 있는 높이(앞 메시지의 활성 막대가 끝난 곳)
  const messages = g.messages.map((m, i) => {
    const k = M[i], self = k.a === k.b; let boxed = false;
    for (const f of F) for (const [n, o] of f.ops.entries()) if (o.a === i) { if (!boxed) top = clear; boxed = true; if (n) { o.y = top; top += 34; } else { f.y = top; o.y = top + 20; top += HEAD; } }
    if (k.mark) top += 14; // <<create>>, <<destroy>> 가 이름 위에 한 줄 더 들어갑니다.
    const y = boxed ? top - (F.some(f => f.a === i) ? 12 : 4) : top, // 조건은 첫 생명선 왼쪽에 있어 메시지와 같은 높이여도 됩니다.
      { branch, loop, ...rest } = m;
    const r = { ...rest, y, ...(m.args && !m.caption && short[i] !== m.args ? { args: short[i], allArgs: m.args } : {}), ...(k.mark && !self ? { stereo: [R((P[k.gap].x + P[k.gap + 1].x) / 2), y - 24] } : {}), label: self ? [R(P[k.a].x + 30 + 10 + textWidth(label(m, i)) / 2), y + 10] : [R((P[k.gap].x + P[k.gap + 1].x) / 2), y - 10] };
    // 상자를 만들지 못했을 때 메시지 앞에 붙일 조건
    for (const f of F) for (const o of f.ops) if (o.a === i) { const w = f.type === "loop" ? "each" : "when"; r[w] = r[w] ? `${r[w]}, ${o.guard}` : o.guard; }
    const again = m.type !== "return" && m.type !== "request" && i + 1 < g.messages.length && g.messages[i + 1].to === m.to; // 같은 곳에 잇달아 놓이는 막대가 한 덩어리로 보이지 않게 띄웁니다.
    top = y + STEP + (self ? 20 : 0) + (again ? 8 : 0); clear = y + (m.type === "return" ? 13 : BAR + (self ? 26 : 6)); // 호출한 쪽의 막대는 안쪽 호출보다 조금 더 내려옵니다.
    const closing = F.filter(f => f.b === i).reverse(); for (const f of closing) { f.bottom = clear; clear += 8; } if (closing.length) top = clear + STEP - 12;
    return r;
  });
  const frames = F.map(f => { const x = R(P[f.lo].x - f.left); return { type: f.type, x, y: f.y, w: R(P[f.hi].x + f.right) - x, h: f.bottom - f.y, operands: f.ops.map((o, n) => ({ guard: o.guard, y: o.y, h: (n + 1 < f.ops.length ? f.ops[n + 1].y : f.bottom) - o.y })) }; });
  const bottom = Math.max(top, clear) + 26, right = R(Math.max(...P.map(p => p.x + p.w / 2), ...frames.map(f => f.x + f.w), ...M.filter(m => m.a === m.b).map(m => P[m.a].x + m.need)));
  return { ...g, participants: g.participants.map((p, i) => ({ ...p, cx: R(P[i].x), w: R(P[i].w) })), messages, frames, bottom, right, ...(g.frame ? { outline: { x: 12, y: 12, w: Math.max(right + 8, textWidth(g.frame) + 80), h: bottom + 4 } } : {}) };
}

// ── 메모 ── 배치가 끝난 그림에서 비어 있는 자리를 찾습니다.
function wrap(text, width) {
  const out = []; for (const line of String(text).split(/\r?\n/)) { let cur = ""; for (const w of line.split(/(\s+)/)) for (const c of textWidth(w) > width ? w : [w]) { if (cur && textWidth(cur + c) > width) { out.push(cur.trimEnd()); cur = c.trimStart(); } else cur += c; } out.push(cur); }
  return out;
}
// 그림에 놓인 것들. boxes: 도형, labels: 글자, lines: 선
function shapes(a) {
  const lab = (c, t) => (Array.isArray(c) ? [{ x: c[0] - textWidth(t) / 2, y: c[1] - LABEL_H / 2, w: textWidth(t), h: LABEL_H }] : []), boxes = new Map([...(a.nodes || []), ...(a.classes || []), ...(a.usecases || []), ...(a.actors || []), ...(a.states || []), ...(a.elements || []), ...(a.participants || [])].map(n => [n.id, n]));
  const edges = a.flows || a.relations || a.transitions || a.links || [], sd = a.outline ? [a.outline] : [];
  return { boxes, lines: [...edges.map(e => e.points), ...edges.filter(e => e.viaPoints).map(e => e.viaPoints), ...[...(a.type === "activity" ? a.lanes || [] : []), ...(a.boundary ? [a.boundary] : []), ...sd].map(rim)],
    labels: [...(a.nodes || []).filter(n => n.text).map(n => n.text), ...(a.type === "activity" ? (a.lanes || []).map(l => (a.across ? { ...l, w: 22 } : { ...l, h: 22 })) : []), ...(a.boundary ? [{ ...a.boundary, h: 24 }] : []), ...sd.map(f => ({ ...f, w: textWidth(a.frame) + 50, h: 22 })), ...(a.messages || []).flatMap(m => [{ x: m.arrow[0] - ARROW / 2, y: m.arrow[1] - ROW / 2, w: ARROW, h: ROW }, ...lab(m.label, m.shown), ...lab(m.stereo, STEREO[m.type])]), ...(a.classes || a.elements || []).flatMap(c => (c.ports || []).flatMap(p => [p, ...lab(p.nameAt, p.name)])),
      ...edges.flatMap(e => [...lab(e.label, e.text || (e.guard ? guardText(e.guard) : `<<${e.type}>>`)), ...lab(e.labelAt, `-${e.label}`), ...lab(e.multAt, e.multiplicity)])] };
}
function annotate(a) {
  if (!a.notes || !a.notes.length) return a;
  const size = n => { const L = wrap(n.text, 180); return { target: n.target, text: L.join("\r\n"), w: Math.max(80, ...L.map(textWidth)) + 26, h: 13 * L.length + 16 }; };
  if (a.type === "sequence") { // 오른쪽 여백에 메시지 높이를 맞춰 놓고 번호로 가리킵니다. 선으로 이으면 생명선을 여러 번 가로지릅니다.
    const x = Math.max(a.right, a.outline ? a.outline.x + a.outline.w : 0) + 26; let low = 40;
    const N = a.notes.map((n, i) => { const k = /^m(\d+)$/.exec(n.target || ""), p = !k && a.participants.find(q => q.id === n.target); return { i, y: k ? a.messages[k[1] - 1].y - 12 : 40, n: size({ text: k ? `(${k[1]}) ${n.text}` : p ? `${p.name}: ${n.text}` : n.text }) }; }).sort((p, q) => p.y - q.y || p.i - q.i);
    return { ...a, notes: N.map(({ y, n }) => { n.x = x; n.y = R(Math.max(y, low)); low = n.y + n.h + 10; return n; }) };
  }
  const { boxes, labels, lines } = shapes(a), all = [...boxes.values()], segs = lines.flatMap(l => segments(l || [])), done = [], maxX = Math.max(...all.map(b => b.x + b.w), ...segs.flat().map(p => p[0])), maxY = Math.max(...all.map(b => b.y + b.h), ...segs.flat().map(p => p[1]));
  const holds = (q, t) => q.x <= t.x && q.y <= t.y && q.x + q.w >= t.x + t.w && q.y + q.h >= t.y + t.h; // 대상과, 대상을 담은 항목은 연결선이 지나갑니다.
  const notes = a.notes.map(n => { const k = a.type === "collaboration" && /^m(\d+)$/.exec(n.target || ""); return { ...size(k ? { text: `(${k[1]}) ${n.text}` } : n), near: k && a.messages[k[1] - 1].label }; }).map(({ near, ...n }) => {
    const t = boxes.get(n.target), c = t ? [t.x + t.w / 2, t.y + t.h / 2] : near || [maxX, 40]; let best = null;
    for (let x = 14; x <= maxX + 40; x += 12) for (let y = 14; y <= maxY + 40; y += 12) {
      const b = { x, y, w: n.w, h: n.h }, pad = { x: x - 14, y: y - 14, w: n.w + 28, h: n.h + 28 }, tight = { x: x - 5, y: y - 5, w: n.w + 10, h: n.h + 10 }, m = [x + n.w / 2, y + n.h / 2]; let cost = Math.hypot(m[0] - c[0], m[1] - c[1]) * 0.5;
      if (best && cost >= best.cost) continue;
      cost += 5000 * [...all, ...labels, ...done].filter(q => hit(pad, q)).length + 3000 * segs.filter(s => crosses(s[0], s[1], tight)).length;
      if (t && (!best || cost < best.cost)) cost += 2000 * [...all.filter(q => !holds(q, t)), ...labels, ...done].filter(q => crosses(m, c, q)).length + 60 * segs.filter(s => cut(m, c, s[0], s[1])).length;
      if (!best || cost < best.cost) best = { cost, b };
    }
    done.push(best.b); return { ...n, ...best.b };
  });
  return { ...a, notes };
}
const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])), cut = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);

const ARRANGE = { activity, class: classes, usecase, sequence, component: structure, deployment: structure, state, collaboration };
const arrange = g => annotate(ARRANGE[g.type](g));

module.exports = { arrange, shapes, transitionText, actionsOf, talkText, ARROW, textWidth, crosses, hit, segments, guardText, LABEL_H };
