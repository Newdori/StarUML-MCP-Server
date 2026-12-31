"use strict";
// 시퀀스는 한 장에 모두 그립니다. StarUML 5 의 화면에 들어가지 않을 때만 여러 장으로 나눕니다. 다른 종류는 나눌 곳을 정할 수 없어 알리기만 합니다.
// 화면은 5000x5000 으로 고정돼 있습니다. 더 크게 그리면 그림 파일은 나오지만 창에서는 그 아래와 오른쪽을 보거나 고칠 수 없습니다.
const { arrange, shapes, segments } = require("./layout"), { framesOf, reaches, span } = require("./frames");
const PAGE = 5000, ROOM = PAGE - 20, AGAIN = " (이어서)";

function size(a) {
  const o = a.outline, N = Array.isArray(a.notes) ? a.notes : [];
  if (a.type !== "sequence") {
    const { boxes, labels, lines } = shapes(a), B = [...boxes.values(), ...labels, ...N], P = lines.flatMap(l => segments(l || [])).flat();
    return { w: Math.max(...B.map(b => b.x + b.w), ...P.map(p => p[0])), h: Math.max(...B.map(b => b.y + b.h), ...P.map(p => p[1])) };
  }
  return { w: Math.max(a.right, o ? o.x + o.w : 0, ...N.map(n => n.x + n.w)), h: Math.max(a.bottom, o ? o.y + o.h : 0, ...N.map(n => n.y + n.h)) };
}
const fits = g => { const s = size(arrange(g)); return s.w <= ROOM && s.h <= ROOM; };

// s~e 번째 메시지(0부터)만 담은 한 장. 앞 장에서 이어지는 상자는 다시 열고 표시를 붙입니다.
function part(g, frames, s, e) {
  const messages = g.messages.slice(s, e + 1).map(({ branch, loop, ...m }) => m), used = new Set(messages.flatMap(m => [m.from, m.to]));
  const F = frames.filter(f => span(f)[0] - 1 <= e && span(f)[1] - 1 >= s).map(f => ({ ...f, operands: f.operands.filter(o => o.first - 1 <= e && o.last - 1 >= s).map((o, n) => ({ ...o, guard: !n && span(f)[0] - 1 < s ? o.guard + AGAIN : o.guard, first: Math.max(o.first - s, 1), last: Math.min(o.last, e + 1) - s })) }));
  const notes = (g.notes || []).flatMap(n => { const k = /^m(\d+)$/.exec(n.target || ""); if (k) return k[1] - 1 >= s && k[1] - 1 <= e ? [{ ...n, target: `m${k[1] - s}` }] : []; return (n.target ? used.has(n.target) && !g.messages.slice(0, s).some(m => m.from === n.target || m.to === n.target) : !s) ? [n] : []; });
  return { ...g, participants: g.participants.filter(p => used.has(p.id)), messages, frames: F, ...(g.notes ? { notes } : {}) };
}

// i 번째 앞에서 자를 때 끊기는 상자와 호출의 값. 새 흐름이 시작하는 곳이 가장 쌉니다.
function prices(g, frames) {
  const to = reaches(g.messages), S = frames.map(f => span(f).map(n => n - 1));
  return g.messages.map((m, i) => ({ open: S.filter(([a, b]) => a < i && b >= i).length, call: to.slice(0, i).filter((t, k) => t >= i && g.messages[k].type !== "request").length, mid: m.type === "request" ? 0 : 2 })).map(p => ({ ...p, cost: 10 * p.open + 6 * p.call + p.mid }));
}
// 나눌 곳. 장수가 가장 적은 것 가운데 상자와 호출을 덜 끊고 길이가 고른 것을 고릅니다.
function cuts(g, frames, room) {
  const a = arrange({ ...g, frames, notes: undefined }), n = g.messages.length, P = prices(g, frames), S = a.frames.map((f, i) => ({ y: f.y, end: f.y + f.h, from: span(frames[i])[0] - 1, to: span(frames[i])[1] - 1 }));
  const top = g.messages.map((_, i) => Math.min(a.messages[i].y - 28, ...S.filter(f => f.from === i).map(f => f.y))), end = g.messages.map((_, i) => Math.max(a.messages[i].y + 36, ...S.filter(f => f.to === i).map(f => f.end)));
  const best = Array(n + 1).fill(null); best[n] = { cost: 0 };
  for (let s = n - 1; s >= 0; s--) for (let e = s; e < n; e++) {
    const h = 170 + P[s].open * 52 + end[e] - top[s] + (e + 1 < n ? P[e + 1].open * 8 : 0); if (h > room && e > s) break;
    const cost = 1000 + 3 * (1 - h / room) ** 2 + (e + 1 < n ? P[e + 1].cost : 0) + best[e + 1].cost;
    if (!best[s] || cost < best[s].cost) best[s] = { cost, next: e + 1 };
  }
  const out = []; for (let s = 0; s < n; s = best[s].next) out.push([s, best[s].next - 1]);
  return out;
}

function pages(g) {
  if (g.type !== "sequence" || fits(g)) return [g];
  const frames = framesOf(g), split = (s, e) => {
    const q = part(g, frames, s, e); if (s === e || fits(q)) return [q];
    const L = cuts(q, q.frames, ROOM); if (L.length > 1) return L.flatMap(([a, b]) => split(s + a, s + b));
    // 높이는 맞는데 폭이 넘칩니다. 참여자가 줄어 폭이 맞을 때까지 뒤를 덜어 내되, 그 근처에서 덜 끊기는 곳을 고릅니다.
    let lo = s, hi = e; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fits(part(g, frames, s, m))) lo = m; else hi = m; }
    const P = prices(g, frames); let c = lo + 1; for (let i = lo; i > s + (lo - s) * 0.75; i--) if (P[i].cost < P[c].cost) c = i;
    return [part(g, frames, s, c - 1), ...split(c, e)];
  };
  const out = split(0, g.messages.length - 1);
  return out.map((p, i) => ({ ...p, name: `${g.name} (${i + 1}/${out.length})` }));
}

// 배치를 끝낸 그림이 화면보다 크면 알릴 글
function tooBig(a) {
  const { w, h } = size(a), out = [w > PAGE && "오른쪽", h > PAGE && "아래쪽"].filter(Boolean);
  return out.length ? `'${a.name}' 은 크기가 ${Math.ceil(w)}x${Math.ceil(h)} 이라 StarUML 화면(${PAGE}x${PAGE})을 넘습니다. 넘는 ${out.join("과 ")} 부분은 그림 파일에는 나오지만 창에서 보거나 고칠 수 없습니다. 창에서 고치려면 항목을 나눠 여러 장으로 그리세요.` : "";
}

module.exports = { pages, size, tooBig, PAGE };
