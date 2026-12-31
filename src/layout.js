"use strict";
// 다이어그램 자동 배치. 좌표는 모두 여기서 정하고 엔진은 그대로 그리기만 합니다.
// 가독성 규칙: 선은 도형을 가로지르지 않고, 글자는 도형·선·다른 글자와 겹치지 않는 자리에 둡니다.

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
function layered(nodes, edges, { gapX, gapY, merge }) {
  const N = new Map(nodes.map(n => [n.id, { extra: 0, ...n, out: [], in: [], rank: 0 }]));
  const E = edges.map((e, i) => ({ i, a: N.get(e.from), b: N.get(e.to), back: false })).filter(e => e.a && e.b && e.a !== e.b);
  E.forEach(e => { e.a.out.push(e); e.b.in.push(e); });
  const ext = n => [n.w / 2, n.w / 2 + n.extra];

  const state = new Map(); // 되돌아가는 선(반복) 찾기
  const dfs = n => { state.set(n, 1); for (const e of n.out) { if (state.get(e.b) === 1) e.back = true; else if (!state.has(e.b)) dfs(e.b); } state.set(n, 2); };
  for (const n of N.values()) if (!n.in.length) dfs(n);
  for (const n of N.values()) if (!state.has(n)) dfs(n);
  const memo = new Map();
  const rank = n => { if (memo.has(n)) return memo.get(n); memo.set(n, 0); const r = Math.max(-1, ...n.in.filter(e => !e.back).map(e => rank(e.a))) + 1; memo.set(n, r); return r; };
  const linked = [...N.values()].filter(n => n.in.length + n.out.length), alone = [...N.values()].filter(n => !(n.in.length + n.out.length));
  linked.forEach(n => { n.rank = rank(n); });
  linked.filter(n => !n.in.some(e => !e.back) && n.out.some(e => !e.back)).forEach(n => { n.rank = Math.max(0, Math.min(...n.out.filter(e => !e.back).map(e => e.b.rank)) - 1); });

  const rows = [], near = new Map(), put = n => (rows[n.rank] ||= []).push(n);
  const tie = (a, b) => { for (const [p, q] of [[a, b], [b, a]]) { if (!near.has(p)) near.set(p, []); near.get(p).push(q); } };
  linked.sort((a, b) => a.rank - b.rank).forEach(put);
  for (const e of E) { // 긴 선과 되돌아가는 선이 지나갈 자리
    e.chain = [];
    const slot = (r, beside) => { const d = { dummy: true, w: 14, h: 0, extra: 0, rank: r, beside }; e.chain.push(d); put(d); };
    if (e.back) for (let r = e.a.rank; r >= e.b.rank; r--) slot(r, r === e.a.rank ? e.a : r === e.b.rank ? e.b : null);
    else for (let r = e.a.rank + 1; r < e.b.rank; r++) slot(r, null);
    const seq = e.back ? e.chain : [e.a, ...e.chain, e.b];
    for (let k = 1; k < seq.length; k++) tie(seq[k - 1], seq[k]);
  }
  const index = () => rows.forEach(r => r.forEach((n, i) => { n.pos = i; }));
  // 되돌아가는 선은 도형 바로 왼쪽으로 지나가게 합니다(오른쪽은 조건 글자 자리).
  const besides = () => rows.forEach((r, k) => { const d = r.filter(n => n.beside); if (!d.length) return; const rest = r.filter(n => !n.beside); d.forEach(n => rest.splice(rest.indexOf(n.beside), 0, n)); rows[k] = rest; });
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

  const setX = (r, want) => { place(rows[r], rows[r].map(want), gapX, ext).forEach((x, i) => { rows[r][i].x = x; }); };
  rows.forEach((_, r) => setX(r, n => n.pos * 10));
  for (let t = 0; t < 24; t++) {
    const order = rows.map((_, i) => i); if (t % 2) order.reverse();
    for (const r of order) setX(r, n => { const m = near.get(n) || []; return m.length ? avg(m.map(x => x.x)) : n.x; });
  }
  for (let r = 1; r < rows.length; r++) setX(r, n => { const m = (near.get(n) || []).filter(x => x.rank === r - 1); return m.length ? avg(m.map(x => x.x)) : n.x; });
  const all = rows.flat(), minX = all.length ? Math.min(...all.map(n => n.x - n.w / 2)) : 0;
  all.forEach(n => { n.x = R(n.x + 40 - minX); });

  // 선이 도형의 위·아래 변에 붙는 위치. 여러 선이면 폭을 나누어 씁니다.
  const nextOf = e => e.chain[0] || e.b, prevOf = e => e.chain[e.chain.length - 1] || e.a;
  const free = (row, x1, x2, except) => !row.some(n => n !== except && !n.dummy && n.x - n.w / 2 - 6 < Math.max(x1, x2) && n.x + n.w / 2 + n.extra * 0 + 6 > Math.min(x1, x2));
  for (const n of linked) {
    const outs = n.out.filter(e => !e.back), ins = n.in.filter(e => !e.back), leftBusy = n.in.some(e => e.back);
    if (n.diamond) for (const dir of [-1, 1]) {
      // 갈래가 여럿이면 가장 바깥 것만 옆 꼭짓점에서, 나머지는 아래에서 나갑니다.
      const c = outs.filter(e => Math.sign(nextOf(e).x - n.x) === dir).sort((a, b) => Math.abs(nextOf(b).x - n.x) - Math.abs(nextOf(a).x - n.x));
      if (c.length && !(dir < 0 && leftBusy) && Math.abs(nextOf(c[0]).x - n.x) > n.w / 2 + 8 && free(rows[n.rank], n.x, nextOf(c[0]).x, n)) c[0].side = true;
    }
    const spread = (list, key, other) => {
      list = list.filter(e => !e.side); list.sort((a, b) => other(a).x - other(b).x);
      const span = Math.min(n.w * 0.7, (list.length - 1) * (n.diamond ? 8 : 26));
      list.forEach((e, i) => { e[key] = R(list.length === 1 ? n.x : n.x - span / 2 + (span * i) / (list.length - 1)); });
    };
    spread(outs, "pa", nextOf);
    if (merge) ins.forEach(e => { e.pb = n.x; }); else spread(ins, "pb", prevOf);
  }
  // 살짝 어긋난 선은 곧게 폅니다.
  for (const e of E) if (!e.back && !e.side && !e.chain.length && Math.abs(e.pa - e.pb) < 16 && !e.a.diamond && !merge) e.pb = e.b.in.filter(x => !x.back).length === 1 ? e.pa : e.pb;

  // 층 사이 통로에서 가로로 움직이는 구간을 서로 다른 높이에 배정
  const lanes = rows.map(() => []);
  for (const e of E) {
    const seq = e.back ? [...e.chain].reverse() : [e.a, ...e.chain, e.b]; e.jogs = [];
    for (let k = 1; k < seq.length; k++) {
      const x1 = k === 1 && !e.back ? (e.side ? nextOf(e).x : e.pa) : seq[k - 1].x, x2 = k === seq.length - 1 && !e.back ? e.pb : seq[k].x;
      const j = { x1: e.side && k === 1 && seq.length === 2 ? e.pb : x1, x2, r: seq[k - 1].rank, group: merge && k === seq.length - 1 && !e.back ? e.b : e, lane: 0 };
      if (e.side && k === 1) j.x1 = seq.length === 2 ? e.pb : seq[1].x;
      e.jogs.push(j); if (Math.abs(j.x1 - j.x2) > 1) lanes[j.r].push(j);
    }
  }
  const used = lanes.map(list => {
    const tracks = [];
    list.sort((a, b) => Math.abs(a.x1 - a.x2) - Math.abs(b.x1 - b.x2));
    for (const j of list) {
      const lo = Math.min(j.x1, j.x2) - 8, hi = Math.max(j.x1, j.x2) + 8;
      let t = tracks.findIndex(tr => tr.every(o => o.group === j.group || o.hi < lo || o.lo > hi)); if (t < 0) { t = tracks.length; tracks.push([]); }
      tracks[t].push({ lo, hi, group: j.group }); j.lane = t;
    }
    return tracks.length;
  });
  let y = 40; const bottom = [], high = [];
  rows.forEach((r, i) => { const h = Math.max(20, ...r.map(n => n.h)); r.forEach(n => { n.y = R(y + h / 2); }); bottom.push(y + h); high.push(Math.max(gapY, 30 + 16 * used[i])); y += h + high[i]; });
  const laneY = j => R(bottom[j.r] + high[j.r] / 2 + (j.lane - (used[j.r] - 1) / 2) * 16);

  const lines = edges.map(() => null);
  for (const e of E) {
    let pts;
    if (e.back) {
      pts = [[e.b.x, e.b.y], [e.chain[e.chain.length - 1].x, e.b.y]];
      e.jogs.forEach(j => pts.push([j.x1, laneY(j)], [j.x2, laneY(j)]));
      pts.push([e.chain[0].x, e.a.y], [e.a.x, e.a.y]); pts.reverse();
    } else {
      pts = e.side ? [[e.a.x, e.a.y], [e.jogs[0].x1, e.a.y]] : [[e.pa, e.a.y]];
      e.jogs.forEach(j => pts.push([j.x1, laneY(j)], [j.x2, laneY(j)]));
      pts.push([e.pb, e.b.y]);
    }
    lines[e.i] = simplify(pts);
  }
  let x = 40, h = 0; // 관계가 없는 도형은 아래에 줄지어 놓기
  for (const n of alone) { if (x > 40 && x + n.w > 1200) { x = 40; y += h + gapY; h = 0; } n.x = R(x + n.w / 2); n.y = R(y + n.h / 2); x += n.w + n.extra + gapX; h = Math.max(h, n.h); }
  return { box: new Map([...N.values()].map(n => [n.id, { x: R(n.x - n.w / 2), y: R(n.y - n.h / 2), w: n.w, h: n.h }])), lines };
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

const guardText = g => `[ ${g} ]`;
// 라벨 자리가 없으면 간격을 넓혀 다시 배치합니다.
function tryGaps(make) { let best = null; for (const k of [1, 1.35, 1.8]) { const r = make(k); if (!best || r.worst < best.worst) best = r; if (!r.worst) break; } return best.g; }

function activity(g) {
  const size = n => (n.kind === "start" || n.kind === "end" ? { w: 26, h: 26 } : n.kind === "decision" ? { w: 26, h: 26, extra: textWidth(n.name) + 14, diamond: true } : { w: Math.max(100, textWidth(n.name) + 34), h: 26 });
  return tryGaps(k => {
    const { box, lines } = layered(g.nodes.map(n => ({ id: n.id, ...size(n) })), g.flows, { gapX: 34 * k, gapY: 44 * k, merge: true });
    const nodes = g.nodes.map(n => { const b = box.get(n.id); return { ...n, ...b, ...(n.kind === "decision" ? { text: { x: b.x + b.w + 3, y: b.y - 6, w: textWidth(n.name) + 6, h: 15 } } : {}) }; });
    const wants = g.flows.flatMap((f, i) => (f.guard && lines[i] ? [{ line: i, text: guardText(f.guard), from: "start" }] : []));
    const { out, worst } = placeLabels(wants, lines.map(l => l || []), [...nodes, ...nodes.filter(n => n.text).map(n => n.text)]);
    return { worst, g: { ...g, nodes, flows: g.flows.map((f, i) => ({ ...f, points: lines[i] || [], label: out[wants.findIndex(w => w.line === i)] || null })) } };
  });
}

function classes(g) {
  const full = g.detail !== "overview", rel = g.relations || [], up = r => r.type === "generalization" || r.type === "realization";
  const sig = o => `+${o.name}(${o.params || ""})${o.returns ? ": " + o.returns : ""}`, attr = a => `+${a.name}${a.type ? ": " + a.type : ""}`;
  const items = g.classes.map(c => {
    const at = full ? c.attributes || [] : [], op = full ? c.operations || [] : [];
    return { id: c.id, w: Math.max(110, textWidth(c.name) + 40, ...at.map(a => textWidth(attr(a)) + 16), ...op.map(o => textWidth(sig(o)) + 16)), h: (c.kind === "class" ? 26 : 38) + (full ? 16 + 13 * (at.length + op.length) : 0) };
  });
  return tryGaps(k => {
    // 상위 클래스가 위로 오도록 상속·실현은 방향을 뒤집어 배치합니다.
    const { box, lines } = layered(items, rel.map(r => (up(r) ? { from: r.to, to: r.from } : r)), { gapX: 40 * k, gapY: 60 * k, merge: false });
    lines.forEach((l, i) => { if (l && up(rel[i])) l.reverse(); });
    const cls = g.classes.map(c => ({ ...c, ...box.get(c.id) })), wants = [];
    rel.forEach((r, i) => { if (!lines[i] || up(r) || r.type === "dependency") return; if (r.label) wants.push({ line: i, key: "label", text: `-${r.label}`, from: "end" }); if (r.multiplicity) wants.push({ line: i, key: "mult", text: r.multiplicity, from: "end" }); });
    const { out, worst } = placeLabels(wants, lines.map(l => l || []), cls), at = (i, key) => out[wants.findIndex(w => w.line === i && w.key === key)] || null;
    return { worst, g: { ...g, classes: cls, relations: rel.map((r, i) => ({ ...r, points: lines[i] || [], labelAt: at(i, "label"), multAt: at(i, "mult") })) } };
  });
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
    const { out, worst } = placeLabels(wants, lines, [...boxes.values()]);
    return { worst, g: { ...g, actors: g.actors.map(a => ({ ...a, ...boxes.get(a.id) })), usecases: g.usecases.map(u => ({ ...u, ...boxes.get(u.id) })), links: links.map((l, i) => ({ ...l, points: lines[i], label: out[wants.findIndex(w => w.line === i)] || null })) } };
  });
}

function sequence(g) {
  const label = (m, i) => `${i + 1}${m.loop ? ` *[${m.loop}]` : ""}${m.branch ? ` [${m.branch}]` : ""} : ${m.text}${m.type === "request" || m.type === "return" ? "" : `(${m.args || ""})`}`;
  const P = g.participants.map(p => ({ w: Math.max(90, textWidth(p.name) + 30), x: 0 })), at = new Map(g.participants.map((p, i) => [p.id, i]));
  P.forEach((p, i) => { p.x = i ? P[i - 1].x + Math.max(130, (P[i - 1].w + p.w) / 2 + 30) : 40 + p.w / 2; });
  // 라벨은 이웃한 두 생명선 사이에만 둡니다. 여러 생명선을 건너는 메시지도 글자가 점선에 걸리지 않습니다.
  const M = g.messages.map((m, i) => { const a = at.get(m.from), b = at.get(m.to); return { a, b, lo: Math.min(a, b), hi: Math.max(a, b), need: textWidth(label(m, i)) + (a === b ? 62 : 34) }; });
  const push = (k, lack) => { if (lack > 0) for (; k < P.length; k++) P[k].x += lack; };
  for (const m of [...M].sort((p, q) => p.hi - p.lo - (q.hi - q.lo))) {
    if (m.a === m.b) { if (m.a + 1 < P.length) push(m.a + 1, m.need - (P[m.a + 1].x - P[m.a].x)); m.gap = m.a; continue; }
    let g0 = -1; for (let k = m.lo; k < m.hi; k++) if (P[k + 1].x - P[k].x >= m.need && (g0 < 0 || Math.abs(k - m.a) < Math.abs(g0 - m.a))) g0 = k;
    if (g0 < 0) { g0 = m.a < m.b ? m.a : m.a - 1; push(g0 + 1, m.need - (P[g0 + 1].x - P[g0].x)); }
    m.gap = g0;
  }
  let y = 150;
  const messages = g.messages.map((m, i) => {
    const k = M[i], self = k.a === k.b, r = { ...m, y, label: self ? [R(P[k.a].x + 30 + 10 + textWidth(label(m, i)) / 2), y + 10] : [R((P[k.gap].x + P[k.gap + 1].x) / 2), y - 10] };
    y += self ? 58 : 46; return r;
  });
  return { ...g, participants: g.participants.map((p, i) => ({ ...p, cx: R(P[i].x), w: R(P[i].w) })), messages, bottom: y + 20 };
}

const ARRANGE = { activity, class: classes, usecase, sequence };
const arrange = g => ARRANGE[g.type](g);

module.exports = { arrange, textWidth, crosses, hit, segments, guardText, LABEL_H };
