"use strict";
const test = require("node:test"), assert = require("node:assert"), { draft, refine, report } = require("../src/draft"), { check } = require("../src/validate"), { arrange, crosses, hit, segments, textWidth, guardText, LABEL_H } = require("../src/layout"), { fixture } = require("./helpers");
const { convert, needs, Fragment } = require("../src/convert"), { infer, skeleton } = require("../src/frames"), fs = require("fs"), os = require("os"), path = require("path");
const ALL = ["usecase", "sequence", "activity", "class"], DIRS = ["shop-java", "shop-express", "shop-kotlin", "api-python", "lib-c", "device-cpp", "desk-csharp"];
const run = a => draft({ project_root: fixture("shop-java"), ...a });

test("네 종류의 초안이 모두 소스 근거를 갖고 검사를 통과", () => {
  const r = run({ types: ALL, detail: "both", entries: ["POST /orders"] }), g = Object.fromEntries(r.spec.diagrams.map(d => [d.type + (d.detail || ""), d]));
  assert.deepEqual(Object.keys(g), ["usecase", "sequence", "activity", "classfull", "classoverview"]); assert.deepEqual(check(r.spec).errors, []);
  assert.equal(g.usecase.usecases[0].name, "주문을 생성한다"); assert.match(g.sequence.messages.find(x => x.text === "pay").source, /OrderServiceImpl\.java:26$/);
  assert.ok(g.classoverview.relations.every(x => x.type !== "dependency")); assert.ok(g.classoverview.classes.every(c => !c.attributes)); assert.ok(g.classfull.classes.some(c => c.attributes.length));
});
test("협력 초안은 시퀀스와 같은 호출을 갖고, 초안을 만들 수 없는 종류는 이유를 알린다", () => {
  const r = run({ types: ["sequence", "collaboration"], entries: ["POST /orders"] }), [s, c] = r.spec.diagrams, name = m => `${m.from}>${m.to}:${m.text}`;
  assert.deepEqual(c.messages.map(name), s.messages.filter(m => m.type !== "return").map(name)); assert.ok(c.messages.length > 3); assert.equal(c.frames, undefined); assert.deepEqual(check(r.spec).errors, []); assert.match(r.notes.join(), /협력 .*응답과 조건·반복 2개는 넣지 않았습니다/);
  const h = report(r, "D1"); assert.match(h, /2\.m2 .* → /); assert.doesNotMatch(h, /2\.f1/); const q = refine(r.spec, { "2.actor": "고객" }, ["2.m3"], { notes: [{ target: "2.m4", text: "확인" }] }); assert.deepEqual(q.ignored, []); assert.equal(q.spec.diagrams[1].messages.length, c.messages.length - 1); assert.deepEqual(q.spec.diagrams[1].notes, [{ target: "m3", text: "확인" }]); assert.deepEqual(check(q.spec).errors, []);
  assert.throws(() => run({ types: ["state", "deployment"] }), /상태, 배치 .*staruml_draw_custom/); assert.match(run({ types: ["class", "component"] }).excluded.join(), /컴포넌트 \(소스만으로/);
});
test("대상 고르기: 진입점, 클래스 이름, 장 수 제한", () => {
  assert.deepEqual(run({ types: ["class"], classes: ["order", "OrderService"] }).spec.diagrams[0].classes.map(c => c.name).sort(), ["Order", "OrderService"]);
  const r = run({ types: ["sequence"], max_diagrams: 1 }); assert.equal(r.spec.diagrams.length, 1); assert.match(r.excluded.join(), /entries 로 고르거나/);
  assert.throws(() => run({ types: ["class"], classes: ["없음"] }), /클래스를 찾지 못했습니다: 없음/); assert.throws(() => run({ types: ["usecase"], entries: ["없음"] }), /진입점을 찾지 못했습니다/); assert.throws(() => run({}), /types/);
});

const rim = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]];
const owner = (g, id) => ((g.classes || g.elements || []).find(c => [...(c.ports || []), ...(c.parts || [])].some(p => p.id === id)) || {}).id;
const within = (g, id, x) => (g.relations || []).some(r => r.type === "connector" && r.label && x.t.includes(r.label) && owner(g, r.from) === id && owner(g, r.to) === id); // 클래스 안의 연결선 이름. 그 클래스에서 나가는 선은 테두리 밖만 그려지므로 겹치지 않습니다.
const outer = (g, id) => { const p = []; for (let n = (g.states || g.elements || []).find(x => x.id === (owner(g, id) || id)); n; n = (g.states || g.elements).find(x => x.id === n.in)) p.push(n.id); return p; }; // 자신과, 자신을 담은 항목들
const fits = (b, x) => x.x >= b.x && x.y >= b.y && x.x + x.w <= b.x + b.w && x.y + x.h <= b.y + b.h;
// 담긴 도형은 바깥 도형 안에 온전히 들어가고, 나머지 도형끼리와 선끼리는 겹치지 않아야 함
function apart(a, lines, bad) {
  const B = a.states || a.elements || a.participants;
  B.forEach((p, i) => B.slice(i + 1).forEach(q => { const [o, n] = outer(a, p.id).includes(q.id) ? [q, p] : [p, q], held = outer(a, n.id).includes(o.id); if (held ? !fits({ x: o.x + 4, y: o.y + 24, w: o.w - 8, h: o.h - 28 }, n) : hit(p, q)) bad.push(`도형 ${p.id} 와 ${q.id} ${held ? "의 안팎이 맞지 않음" : "겹침"}`); }));
  const S = lines.flatMap((l, i) => segments(l.pts).map(s => ({ i, l, s })));
  S.forEach((p, k) => S.slice(k + 1).forEach(q => { if (p.i === q.i || p.l.to === q.l.to) return; for (const [u, v] of [[0, 1], [1, 0]]) if ([p.s[1], ...q.s].every(c => c[u] === p.s[0][u])) { const r = [p.s, q.s].map(s => s.map(c => c[v]).sort((x, y) => x - y)); if (Math.min(r[0][1], r[1][1]) - Math.max(r[0][0], r[1][0]) > 4) bad.push(`선 ${p.l.from}→${p.l.to} 과 ${q.l.from}→${q.l.to} 이 포개짐`); } }));
}
// 가독성: 라벨이 도형, 선, 다른 라벨에 가리지 않고 선이 도형을 가로지르지 않아야 함
function overlaps(g) {
  const a = arrange(g), bad = [], box = new Map(), lines = [], labels = [];
  const lab = (c, t) => { if (c) labels.push({ t, x: c[0] - textWidth(t) / 2, y: c[1] - LABEL_H / 2, w: textWidth(t), h: LABEL_H }); };
  if (g.type === "sequence") {
    a.participants.forEach(p => lines.push({ pts: [[p.cx, 80], [p.cx, a.bottom]] })); const X = new Map(a.participants.map(p => [p.id, p.cx]));
    a.messages.forEach((m, i) => { if (m.from !== m.to) lines.push({ pts: [[X.get(m.from), m.y], [X.get(m.to), m.y]] }); lab(m.label, `${i + 1} : ${m.caption || m.text}${m.type === "call" ? `(${(!m.caption && m.args) || ""})` : ""}`); lab(m.stereo, `<<${m.type}>>`); });
    // 조건·반복 상자: 테두리와 칸 사이 선, 왼쪽 위 꼬리표, 조건 글자
    a.frames.forEach((f, n) => {
      lines.push({ from: `상자${n + 1}`, pts: rim(f) }); f.operands.slice(1).forEach(o => lines.push({ from: `칸${n + 1}`, pts: [[f.x, o.y], [f.x + f.w, o.y]] }));
      labels.push({ t: f.type, x: f.x + 1, y: f.y + 1, w: textWidth(f.type) + 18, h: 18 }); f.operands.forEach(o => labels.push({ t: `[${o.guard}]`, x: f.x + 20, y: o.y + 14, w: textWidth(`[${o.guard}]`) - 4, h: LABEL_H }));
      if (f.operands[0].y !== f.y + 20) bad.push(`상자 ${n + 1}: StarUML 은 첫 조건을 언제나 상자 위에서 34픽셀 아래에 씁니다`);
      if (f.h <= 0 || f.operands.some(o => o.h < 30)) bad.push(`상자 ${n + 1} 의 높이가 모자람`);
      a.frames.slice(n + 1).forEach((q, k) => { const inside = q.x > f.x && q.x + q.w < f.x + f.w && q.y > f.y && q.y + q.h < f.y + f.h; if (hit(f, q) && !inside) bad.push(`상자 ${n + 1} 과 ${n + k + 2} 가 어긋나게 겹침`); });
    });
    if (a.outline) lines.push({ from: "sd", pts: rim(a.outline) });
  } else {
    [...(a.nodes || []), ...(a.classes || []), ...(a.usecases || []), ...(a.actors || []), ...(a.states || []), ...(a.elements || []), ...(a.participants || [])].forEach(n => { box.set(n.id, n); if (n.text && n.text.w) labels.push({ t: n.name, ...n.text }); });
    (a.flows || a.relations || a.transitions || a.links).forEach(l => { lines.push({ pts: l.points, from: l.from, to: l.to }); if (g.type === "state") { if (l.text && !l.label) bad.push(`'${l.text}' 의 자리가 없음`); lab(l.label, l.text); } else if (l.guard) lab(l.label, guardText(l.guard)); if (g.elements && l.label) { if (!l.labelAt) bad.push(`'${l.label}' 의 자리가 없음`); lab(l.labelAt, l.label); } if (g.type === "class") { lab(l.labelAt, `-${l.label}`); lab(l.multAt, l.multiplicity); } if (g.type === "usecase" && l.label) lab(l.label, `<<${l.type}>>`); });
    if (g.type === "activity") (a.lanes || []).forEach((l, k) => {
      lines.push({ from: l.name, pts: rim(l), lane: true });
      for (const n of a.nodes) if (["fork", "join"].includes(n.kind) && hit(n, l)) { // 막대는 이어진 노드가 있는 레인까지만 넘어갑니다.
        const at = a.nodes.filter(x => x.id === n.id || a.flows.some(f => (f.from === n.id && f.to === x.id) || (f.to === n.id && f.from === x.id))).filter(x => x.id !== n.id).map(x => a.lanes.findIndex(q => hit(x, q))); if (k < Math.min(...at) || k > Math.max(...at)) bad.push(`막대 ${n.id} 가 상관없는 레인 '${l.name}' 까지 뻗음`);
      }
    });
    if (a.boundary) { lines.push({ from: "경계", pts: rim(a.boundary) }); labels.push({ t: a.boundary.name, x: a.boundary.x + a.boundary.w - textWidth(a.boundary.name) - 6, y: a.boundary.y + 4, w: textWidth(a.boundary.name), h: LABEL_H }); }
    (a.messages || []).forEach(m => { labels.push({ t: `화살표 ${m.text}`, x: m.arrow[0] - 20, y: m.arrow[1] - 3, w: 40, h: 5 }); lab(m.label, m.shown); lab(m.stereo, `<<${m.type}>>`); });
    if (a.outline) { lines.push({ from: "sd", pts: rim(a.outline) }); labels.push({ t: "sd", x: 13, y: 13, w: textWidth(a.frame) + 40, h: 20 }); }
    if (g.type === "state" || g.elements || g.type === "collaboration") apart(a, lines, bad);
    for (const n of a.states || a.elements || []) if ((a.states || a.elements).some(x => x.in === n.id)) labels.push({ t: n.name, x: n.x + n.w / 2 - textWidth(n.name) / 2, y: n.y + 12, w: textWidth(n.name), h: LABEL_H });
    (a.classes || a.elements || []).forEach(c => { (c.ports || []).forEach(p => lab(p.nameAt, p.name)); });
    (a.relations || []).filter(l => l.viaPoints).forEach(l => lines.push({ from: l.from, to: l.via, pts: l.viaPoints }));
  }
  (a.notes || []).forEach((n, i) => { for (const [id, b] of box) if (hit(n, b)) bad.push(`메모 ${i + 1} 이 ${id} 와 겹침`); for (const l of lines) if (segments(l.pts).some(s => crosses(s[0], s[1], n))) bad.push(`메모 ${i + 1} 이 선 ${l.from}→${l.to || ""} 을 가림`); for (const x of labels) if (hit(n, x)) bad.push(`메모 ${i + 1} 이 '${x.t}' 을 가림`); });
  if (g.type !== "usecase" && g.type !== "sequence") for (const l of lines) if (segments(l.pts).some(([p, q]) => p[0] !== q[0] && p[1] !== q[1])) bad.push(`선 ${l.from}→${l.to} 이 비스듬함`);
  for (const l of lines) for (const [id, b] of box) if (!(l.lane && ["fork", "join"].includes(b.kind)) && ![l.from, l.to].some(e => e === id || owner(g, e) === id || outer(g, e).includes(id)) && segments(l.pts).some(s => crosses(s[0], s[1], { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 }))) bad.push(`선 ${l.from}→${l.to} 이 ${id} 를 가로지름`);
  labels.forEach((x, i) => { for (const [id, b] of box) if (hit(x, b) && !within(g, id, x) && !(fits(b, x) && (g.states || g.elements || []).some(n => n.in === id))) bad.push(`'${x.t}' 이 도형 ${id} 와 겹침`); for (const l of lines) if (![l.from, l.to].some(e => within(g, e, x)) && segments(l.pts).some(s => crosses(s[0], s[1], x))) bad.push(`'${x.t}' 이 선 ${l.from || ""}→${l.to || ""} 과 겹침`); labels.slice(i + 1).forEach(y => { if (hit(x, y)) bad.push(`'${x.t}' 과 '${y.t}' 겹침`); }); });
  return bad;
}
for (const d of DIRS) test(`가독성: ${d}`, () => { const r = draft({ project_root: fixture(d), types: [...ALL, "collaboration"], detail: "both", max_diagrams: 10 }); for (const g of r.spec.diagrams) assert.deepEqual(overlaps(g), [], g.name); });
test("가독성: AI 가 다듬은 긴 한글 이름", () => {
  const r = run({ types: ALL, detail: "both" }), long = " 아주 긴 이름을 붙인 경우";
  for (const g of r.spec.diagrams) { [...(g.nodes || []), ...(g.usecases || [])].forEach(n => { if (!["start", "end"].includes(n.kind)) n.name = `이름 ${n.id}${long}`; }); (g.frames || []).forEach(f => f.operands.forEach(o => { o.guard = `조건${long}`; })); assert.deepEqual(overlaps(g), [], g.name); }
});
test("가독성: 무작위 그래프 60개", () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n; let total = 0; const bad = [];
  for (let t = 0; t < 60; t++) {
    const n = 4 + rnd(9), classes = Array.from({ length: n }, (_, i) => ({ id: `k${i}`, name: `Class${"X".repeat(rnd(14))}${i}`, kind: "class", attributes: Array.from({ length: rnd(5) }, (_, k) => ({ name: `f${k}`, type: "int" })), operations: [] })), seen = new Set(), relations = [];
    for (let i = 0; i < n + 2; i++) { const a = rnd(n), b = rnd(n); if (a === b || seen.has(`${a}|${b}`) || seen.has(`${b}|${a}`)) continue; seen.add(`${a}|${b}`); relations.push({ type: ["association", "dependency", "generalization"][rnd(3)], from: `k${a}`, to: `k${b}`, label: `field${i}`, multiplicity: rnd(2) ? "*" : "" }); }
    const o = overlaps({ type: "class", name: `t${t}`, detail: "full", classes, relations }); total++; if (o.length) bad.push(`${t}: ${o.join("; ")}`);
  }
  assert.deepEqual(bad, [], `${bad.length}/${total}`);
});

// 상태, 배치, 협력은 담는 관계와 글자 자리가 많아 무작위로도 확인합니다.
const RANDOM = (() => {
  let seed = 11; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n, A = { assumed: true }, W = ["접수", "결제 대기", "배송 준비 중", "확인", "긴 이름을 가진 상태입니다", "Done", "Order"], word = () => W[rnd(W.length)], many = (n, fn) => Array.from({ length: n }, (_, k) => fn(k));
  return {
    state() {
      const n = 4 + rnd(9), S = [{ id: "i", kind: "start" }], T = [{ from: "i", to: "s0" }], big = [];
      for (let k = 0; k < n; k++) { const s = { id: `s${k}`, name: word() + k, ...A }; if (rnd(4) === 0) big.push(s.id); else if (big.length && rnd(2)) s.in = big[rnd(big.length)]; if (rnd(5) === 0) s.entry = "기록한다"; S.push(s); }
      for (let k = 0; k < n + 3; k++) { const a = S[1 + rnd(n)], b = S[rnd(9) ? 1 + rnd(n) : S.indexOf(a)]; if (a.in !== b.id && b.in !== a.id) T.push({ from: a.id, to: b.id, ...(rnd(4) ? { event: word() } : {}), ...(rnd(3) ? {} : { guard: word() }), ...A }); }
      return { type: "state", states: S, transitions: T };
    },
    deployment() {
      const n = 4 + rnd(9), E = [], R = [], wired = new Set(), up = id => { const p = []; for (let e = E.find(x => x.id === id); e; e = E.find(x => x.id === e.in)) p.push(e.id); return p; }, open = e => (e.ports || []).find(p => !wired.has(p.id));
      for (let k = 0; k < n; k++) { const at = E.filter(e => ["node", "package"].includes(e.kind)), e = { id: `e${k}`, kind: ["node", "package", "component", "artifact", "interface", "node"][rnd(6)], name: word() + k, ...A }; if (at.length && rnd(2)) e.in = at[rnd(at.length)].id; if (!["package", "interface"].includes(e.kind) && rnd(3) === 0) e.ports = many(1 + rnd(3), i => ({ id: `p${k}_${i}`, name: `port${i}` })); E.push(e); }
      for (let k = 0; k < n + 2; k++) { const a = E[rnd(n)], b = E[rnd(n)]; if (up(a.id).includes(b.id) || up(b.id).includes(a.id)) continue; const p = open(a), q = open(b); if (p && q && rnd(2)) { wired.add(p.id).add(q.id); R.push({ type: "connector", from: p.id, to: q.id, label: word(), ...A }); } else R.push({ type: b.kind === "interface" && !["package", "interface"].includes(a.kind) ? "realization" : "dependency", from: a.id, to: b.id, ...(rnd(2) ? { label: word() } : {}), ...A }); }
      return { type: "deployment", elements: E, relations: R };
    },
    collaboration() {
      const n = 2 + rnd(6);
      return { type: "collaboration", participants: many(n, k => ({ id: `p${k}`, name: word() + k, ...(rnd(4) ? {} : { kind: "actor" }) })), messages: many(3 + rnd(14), () => { const a = rnd(n); return { from: `p${a}`, to: `p${rnd(5) ? rnd(n) : a}`, type: ["call", "call", "async", "return", "request", "create"][rnd(6)], text: ["pay", "checkStock", "create", "validateRequest"][rnd(4)], ...(rnd(4) ? {} : { loop: "항목마다" }), ...(rnd(5) ? {} : { branch: "재고 있음" }), ...A }; }), ...(rnd(3) ? {} : { frame: "주문" }) };
    }
  };
})();
for (const type of Object.keys(RANDOM)) test(`가독성: 무작위 ${type} 60개`, () => {
  const bad = []; for (let t = 0; t < 60; t++) { const g = { name: `t${t}`, ...RANDOM[type]() }; assert.deepEqual(check({ project_root: fixture("shop-java"), model: "m", diagrams: [JSON.parse(JSON.stringify(g))] }).errors, [], `${type} ${t}`); const o = overlaps(g); if (o.length) bad.push(`${t}: ${o.join("; ")}`); }
  assert.deepEqual(bad, []);
});
test("협력: 화살표가 붙는 가운데 구간에 글자 자리가 있다", () => {
  for (const g of [require("./all-items").diagrams.find(d => d.type === "collaboration"), ...Array.from({ length: 40 }, (_, t) => ({ name: `t${t}`, ...RANDOM.collaboration() }))]) {
    const a = arrange(g); for (const l of a.links) { const k = Math.floor((l.points.length - 1) / 2), [p, q] = [l.points[k], l.points[k + 1]]; assert.equal(p[1], q[1], g.name); for (const i of l.messages) { const x = a.messages[i].arrow[0]; if (l.from !== l.to) assert.ok(p[0] < q[0] && x - 20 >= p[0] && x + 20 <= q[0], `${g.name} 메시지 ${i + 1}`); } }
  }
});
test("상태: 안에 든 상태는 바깥 상태보다 뒤에 그리고, 자기 전이는 테두리에서 시작한다", () => {
  const a = arrange(require("./all-items").diagrams.find(d => d.type === "state")), at = id => a.states.findIndex(s => s.id === id); for (const s of a.states) if (s.in) assert.ok(at(s.in) < at(s.id), s.id);
  const own = a.transitions.find(t => t.from === t.to), b = a.states[at(own.from)]; assert.equal(own.points.length, 4); assert.deepEqual([own.points[0][0], own.points[3][0]], [b.x + b.w, b.x + b.w]); assert.equal(own.text, "수량 변경 [ 출고 전 ] / 다시 계산");
});

test("그리기에 실패하면 무엇이 남았는지에 맞게 안내한다", () => {
  const { headline } = require("../src/staruml");
  assert.match(headline({ ok: true, text: "" }), /그렸습니다/);
  assert.match(headline({ ok: false, text: "[성공] 시퀀스 - A\n[실패] 클래스" }), /일부만.*중복/);
  assert.match(headline({ ok: false, text: "[중단] StarUML에 저장하지 않은 변경이 있어 새 프로젝트를 열지 않았습니다." }), /그대로/);
});
test("저장이 막혔을 때와 StarUML 에 연결되지 않을 때를 구분한다", () => {
  const { headline, unsaved, NO_COM } = require("../src/staruml"), r = { ok: true, text: "[성공] A\n[저장 실패] C:\\a.uml : 액세스가 거부되었습니다" };
  assert.ok(unsaved(r)); assert.match(headline(r), /그렸지만 파일로 저장하지 못했습니다/); assert.ok(!unsaved({ ok: true, text: "[저장] C:\\a.uml" }));
  assert.match("[중단] 자동화 서버는 개체를 작성할 수 없습니다. (0x800a01ad)", NO_COM); assert.doesNotMatch("[성공] A\n[실패] B : 오류 (0x800a01ad)", NO_COM); // 그린 뒤의 오류로 다시 그리면 안 됨
});
test("다듬기: 번호로 이름을 바꾸고 빼도 검사를 통과한다", () => {
  const s = run({ types: ALL, entries: ["POST /orders"] }).spec, before = JSON.stringify(s), n = t => s.diagrams.findIndex(g => g.type === t) + 1, seq = s.diagrams[n("sequence") - 1], act = s.diagrams[n("activity") - 1].nodes.find(x => x.kind === "decision"), cls = s.diagrams[n("class") - 1].classes.find(c => c.name === "PaymentClient");
  const r = refine(s, { [`${n("sequence")}.F2`]: "선결제 주문", [`${n("activity")}.${act.id}`]: "주문 항목이 비었는가?", [`${n("usecase")}.title`]: "주문 유스케이스", "9.m1": "없음" }, [`${n("class")}.${cls.id}`, `${n("sequence")}.m999`]), g = i => r.spec.diagrams[n(i) - 1];
  assert.equal(g("sequence").frames[1].operands[0].guard, "선결제 주문"); assert.equal(seq.frames[1].operands[0].guard, "request.isPrepaid()"); assert.equal(g("activity").nodes.find(x => x.id === act.id).name, "주문 항목이 비었는가?"); assert.equal(g("usecase").name, "주문 유스케이스");
  assert.ok(!g("class").classes.some(c => c.name === "PaymentClient")); assert.ok(g("class").relations.every(x => x.from !== cls.id && x.to !== cls.id)); assert.deepEqual(r.ignored, ["9.m1", `${n("sequence")}.m999`]);
  assert.deepEqual(check(r.spec).errors, []); assert.equal(JSON.stringify(s), before, "원래 초안은 그대로여야 다시 다듬을 수 있음");
});
test("다듬기: 여러 형식의 labels 와 안내에 나온 번호를 모두 받아들인다", () => {
  const s = run({ types: ALL, entries: ["POST /orders"] }).spec, ids = [...report({ spec: s, notes: [], excluded: [] }, "D1").matchAll(/^ {2}(\d+\.\S+) (?:액터|유스케이스|시스템 경계|작업|분기|조건|반복)(?:\(\w+\) m\d+~m\d+)?: /gm)].map(m => m[1]); assert.ok(ids.length > 5);
  for (const labels of [Object.fromEntries(ids.map(i => [i, "새 이름"])), JSON.stringify(Object.fromEntries(ids.map(i => [i, "새 이름"]))), ids.map(id => ({ id, text: "새 이름" }))]) assert.deepEqual(refine(s, labels).ignored, []);
  assert.deepEqual(refine(s, "그냥 글").ignored, ["labels (JSON 형식이 아님)"]); assert.deepEqual(refine(s, undefined, undefined).spec, s);
});

// ── 조건·반복 상자와 추가 도형 ──
function project(files, fn) { const d = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-t-")); try { for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(d, n), s); return fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } }
const boxes = g => g.frames.map(f => `${f.type} ${f.operands.map(o => `${o.guard}=${g.messages.slice(o.first - 1, o.last).filter(m => m.type !== "return").map(m => m.text).join("+")}`).join(" / ")}`);
const seqOf = (files, entry) => project(files, d => draft({ project_root: d, types: ["sequence"], entries: [entry] }).spec.diagrams[0]);
test("상자: if 갈래는 alt 하나로, 겹친 조건은 안쪽 상자로", () => {
  const g = seqOf({ "A.java": `class Repo { void find() {} void save() {} void drop() {} void other() {} void note() {} void end() {} }
class A { private Repo repo; public static void main(String[] a) { new A().run(1); }
  void run(int n) {
    repo.find();
    for (int i = 0; i < n; i++) {
      if (n > 1) { repo.save(); } else if (n > 0) { repo.drop(); } else { repo.other(); }
    }
    if (n == 3) repo.note();
    switch (n) { case 1: repo.find(); break; default: repo.end(); }
  } }` }, "main");
  assert.deepEqual(boxes(g), ["loop int i = 0; i < n; i++=save+drop+other", "alt n > 1=save / n > 0=drop / 그 외=other", "opt n == 3=note", "alt n = 1=find / n = 그 외=end"]);
});
test("상자: 파이썬과 중괄호 없는 if/else, 나란한 if 는 따로", () => {
  const py = seqOf({ "m.py": "class R:\n    def a(self): pass\n    def b(self): pass\n    def c(self): pass\nclass M:\n    def __init__(self):\n        self.r = R()\n    def go(self, x):\n        if x > 1:\n            self.r.a()\n        elif x > 0:\n            self.r.b()\n        else:\n            self.r.c()\n        for i in x:\n            self.r.a()\nif __name__ == '__main__':\n    M().go(1)\n" }, "E1");
  assert.equal(boxes(py).length, 2); assert.match(boxes(py)[0], /^alt x > 1=a \/ x > 0=b \/ .*=c$/); assert.match(boxes(py)[1], /^loop .*=a$/);
  const js = seqOf({ "S.java": "class R { void a() {} void b() {} void c() {} }\nclass S { private R r; public static void main(String[] x) { new S().go(1); }\n void go(int n) {\n  if (n > 1) r.a();\n  else r.b();\n  if (n > 2) { r.a(); }\n  if (n > 3) { r.c(); }\n } }" }, "main");
  assert.deepEqual(boxes(js), ["alt n > 1=a / 그 외=b", "opt n > 2=a", "opt n > 3=c"]);
});
test("상자: 옛 정의의 branch, loop 로도 만들고, 메시지를 빼면 범위를 맞춘다", () => {
  const m = (from, to, type, o) => ({ from, to, type, text: "x", assumed: true, ...o });
  assert.deepEqual(infer([m("a", "b", "call", { branch: "있음" }), m("b", "c", "call"), m("b", "a", "return"), m("a", "b", "call", { branch: "else" }), m("a", "c", "call", { loop: "매번" })]), [{ type: "alt", operands: [{ guard: "있음", first: 1, last: 3 }, { guard: "그 외", first: 4, last: 4 }] }, { type: "loop", operands: [{ guard: "매번", first: 5, last: 5 }] }]);
  const s = run({ types: ["sequence"], entries: ["POST /orders"] }).spec, f = s.diagrams[0].frames; assert.deepEqual(f.map(x => [x.type, x.operands[0].first, x.operands[0].last]), [["loop", 4, 6], ["opt", 7, 9]]);
  const r = refine(s, {}, ["1.m2", "1.m4", "1.m5", "1.m6"]).spec; assert.deepEqual(r.diagrams[0].frames.map(x => [x.type, x.operands[0].first, x.operands[0].last]), [["opt", 3, 5]]); assert.deepEqual(check(r).errors, []);
  const q = refine(s, {}, ["1.f1"]); assert.deepEqual(q.ignored, []); assert.equal(q.spec.diagrams[0].frames.length, 1); assert.equal(q.spec.diagrams[0].messages.length, s.diagrams[0].messages.length);
  assert.doesNotMatch(skeleton(arrange(s.diagrams[0])), /undefined|NaN/);
});
test("상자: 어긋나게 겹치거나 칸이 맞지 않으면 거부", () => {
  const s = run({ types: ["sequence"], entries: ["POST /orders"] }).spec, bad = frames => check({ ...s, diagrams: [{ ...s.diagrams[0], frames }] }).errors.join("\n"), op = (first, last) => ({ guard: "g", first, last });
  assert.match(bad([{ type: "loop", operands: [op(2, 5)] }, { type: "opt", operands: [op(4, 7)] }]), /어긋나게/); assert.match(bad([{ type: "alt", operands: [op(2, 3)] }]), /둘 이상/); assert.match(bad([{ type: "alt", operands: [op(2, 3), op(5, 6)] }]), /이어져야/);
  assert.match(bad([{ type: "loop", operands: [op(2, 99)] }]), /사이의 first, last/); assert.match(bad([{ type: "ref", operands: [op(2, 3)] }]), /type 은/); assert.equal(bad([{ type: "par", operands: [op(2, 3), op(4, 5)] }]), "");
});
test("StarUML 도구 상자의 모든 항목: 검사, 가독성", () => {
  const spec = require("./all-items"); assert.deepEqual(check(spec).errors, []); for (const g of spec.diagrams) assert.deepEqual(overlaps(g), [], g.name);
  assert.deepEqual(spec.diagrams.map(g => needs(arrange(g))), [true, true, true, true, false, true, true, true, true]);
});
test("스윔레인: 노드는 제 레인 안에, 막대는 이어진 흐름을 덮는다", () => {
  for (const g of require("./all-items").diagrams.filter(d => d.type === "activity")) {
    const a = arrange(g), in_ = (id, k) => { const n = a.nodes.find(x => x.id === id), l = a.lanes[k]; return n.x >= l.x && n.y >= l.y && n.x + n.w <= l.x + l.w && n.y + n.h <= l.y + l.h; };
    for (const [id, k] of [["a1", 0], ["o1", 0], ["en", 0], ["r1", 1], ["a3", 1], ["s2", 1], ["w1", 2], ["x1", 2]]) assert.ok(in_(id, k), `${g.name} ${id}`);
    a.lanes.slice(1).forEach((l, i) => { const p = a.lanes[i]; assert.equal(a.across ? p.y + p.h : p.x + p.w, a.across ? l.y : l.x); });
  }
});
test("추가 도형 검사: 잘못된 연결을 거부", () => {
  const spec = require("./all-items"), edit = (i, fn) => { const s = JSON.parse(JSON.stringify(spec)); fn(s.diagrams[i]); return check(s).errors.join("\n"); };
  assert.match(edit(1, g => { g.nodes[1].lane = "없음"; }), /lanes 에 없습니다/); assert.match(edit(1, g => { g.flows = g.flows.filter(f => f.from !== "fk" || f.to === "s1"); }), /fork 'fk'/); assert.match(edit(1, g => { g.notes[0].target = "zz"; }), /target 'zz'/);
  assert.match(edit(3, g => { g.relations.push({ type: "connector", from: "p1", to: "p3", assumed: true }); }), /하나만/); assert.match(edit(3, g => { g.relations.push({ type: "association", from: "k", to: "cu", assumed: true }); }), /이을 수 없는/); assert.match(edit(3, g => { g.relations[5].via = "cu"; }), /via/);
  assert.match(edit(0, g => { g.links.push({ type: "include", from: "u1", to: "k", assumed: true }); }), /이을 수 없는/);
});
test("다듬기: 메모와 스윔레인", () => {
  const s = run({ types: ["sequence", "activity"], entries: ["POST /orders"] }).spec, act = s.diagrams[1].nodes.find(x => x.kind === "action");
  const r = refine(s, {}, ["1.m3"], { notes: [{ target: "1.m4", text: "재고 확인" }, { target: "1.m3", text: "빠진 메시지" }, { target: "9.m1", text: "없음" }], lanes: [{ name: "주문 서버", items: [`2.${act.id}`] }, { name: "없음", items: ["2.zz"] }] });
  assert.deepEqual(r.spec.diagrams[0].notes, [{ target: "m3", text: "재고 확인" }]); assert.deepEqual(r.spec.diagrams[1].lanes, [{ id: "L1", name: "주문 서버" }]); assert.deepEqual(r.ignored, ["메모 1.m3", "메모 9.m1", "레인 2.zz"]); assert.ok(r.missing.length > 1 && !r.missing.some(x => x.startsWith(`2.${act.id} `))); assert.deepEqual(refine(s, {}, []).missing, []);
  assert.deepEqual(check(r.spec).errors, []); for (const g of r.spec.diagrams) assert.deepEqual(overlaps(g), []);
});
test("종류 바꾸기: 해당 항목만 바꾸고 목록 번호를 이어 붙인다", () => {
  const O = (n, t, g, ...b) => [`<XPD:OBJ name="${n}" type="${t}" guid="${g}">`, ...b, "</XPD:OBJ>"].join("\r\n"), A = (n, t, v) => `<XPD:ATTR name="${n}" type="${t}">${v}</XPD:ATTR>`;
  const F = new Fragment(O("DocumentElement", "UMLModel", "M", A("#Views", "integer", 1), "<XPD:REF name=\"Views[0]\">V</XPD:REF>", O("OwnedElements[0]", "UMLClass", "C", A("#OwnedPorts", "integer", 9), "") , A("Name", "string", "m")) + "\r\n");
  F.push("M", "Views", [n => [`<XPD:REF name="${n}">W</XPD:REF>`]]); assert.match(F.text, /#Views" type="integer">2<[^]*Views\[0\]">V<[^]*Views\[1\]">W<[^]*OwnedElements/); F.push("M", "OwnedPorts", [n => O(n, "UMLPort", "P").split("\r\n")]); assert.match(F.text, /#OwnedPorts" type="integer">9</); assert.match(F.text, /#OwnedPorts" type="integer">1<[^]*OwnedPorts\[0\]" type="UMLPort"/);
  F.type("C", "UMLClass", "UMLArtifact"); assert.match(F.text, /type="UMLArtifact" guid="C"/); assert.throws(() => F.type("C", "UMLClass", "X"), /아닙니다/); assert.throws(() => F.find("zz"), /없는/);
  assert.throws(() => convert("<x/>", [{ type: "usecase", boundary: { name: "a" } }], new Map()), /항목 번호/);
});
test("종류 바꾸기: 아티팩트, 흐름 종료, 협력의 sd 프레임", () => {
  const O = (t, g, ...b) => [`<XPD:OBJ name="x" type="${t}" guid="${g}">`, ...b, "</XPD:OBJ>"].join("\r\n"), src = [O("UMLSignal", "A"), O("UMLSignalView", "AV"), O("UMLSignalView", "AW"), O("UMLFinalState", "F"), O("UMLFinalStateView", "FV"), O("UMLTextView", "T", '<XPD:ATTR name="Text" type="string">주문</XPD:ATTR>'), O("UMLInteractionInstanceSet", "I"), O("UMLDeploymentDiagramView", "D"), O("UMLDeploymentDiagramView", "E")].join("\r\n") + "\r\n";
  const jar = { elements: [{ id: "a", kind: "artifact" }] }, r = convert(src, [{ type: "deployment", ...jar }, { type: "component", ...jar }, { type: "state", states: [{ id: "f", kind: "flowend" }] }, { type: "collaboration", frame: "주문", outline: {} }], new Map([["0.m.a", "A"], ["0.v.a", "AV"], ["1.m.a", "A"], ["1.v.a", "AW"], ["0.v.@diagram", "D"], ["1.v.@diagram", "E"], ["2.m.f", "F"], ["2.v.f", "FV"], ["3.v.@frame", "T"], ["3.m.@iis", "I"]]));
  for (const t of ['UMLArtifact" guid="A"', 'UMLArtifactView" guid="AV"', 'UMLArtifactView" guid="AW"', 'UMLFlowFinalState" guid="F"', 'UMLFlowFinalStateView" guid="FV"', 'UMLFrameView" guid="T"']) assert.ok(r.includes(`type="${t}`), t);
  assert.doesNotMatch(r, /UMLSignal|UMLTextView/); const frame = /type="UMLFrame" guid="([^"]+)"/.exec(r)[1]; assert.ok(r.includes(`<XPD:REF name="Model">${frame}<`)); assert.match(r, /name="Views\[0\]">T</);
});
test("열거형: 값을 읽고 메서드로 착각하지 않는다", () => project({ "A.java": "public enum St {\n  @Deprecated NEW(\"c, d\"), PAID { int f() { return 1; } },\n  SENT;\n  private String code;\n  public boolean done() { return true; }\n}\n", "b.ts": "export enum Color { Red = 1, Green }\n", "c.cs": "namespace N { public enum Level { [X] Low, Mid = 5 } }\n", "d.py": "from enum import Enum\nclass Kind(Enum):\n    A = 1\n    def f(self):\n        x = 1\n", "e.cpp": "enum class Mode { Idle, Run };\n", "f.kt": "enum class Way(val n: Int) { UP(1), DOWN(2); fun go() = n }\n" }, d => {
  const r = draft({ project_root: d, types: ["class"] }), c = Object.fromEntries(r.spec.diagrams[0].classes.map(x => [x.name, x])); assert.ok(Object.values(c).every(x => x.kind === "enum"));
  assert.deepEqual(Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x.literals.join()])), { St: "NEW,PAID,SENT", Color: "Red,Green", Level: "Low,Mid", Kind: "A", Mode: "Idle,Run", Way: "UP,DOWN" }); assert.deepEqual(c.St.operations.map(o => o.name), ["done"]);
}));
// ── branch, loop 로 적은 정의 읽기 ──
const { unclear, dropped } = require("../src/frames"), call = (branch, loop, from = "a", to = "b", type = "call") => ({ from, to, type, text: "x", branch, loop, assumed: true });
const show = m => infer(m).map(f => `${f.type} ${f.operands.map(o => `${o.guard}=${o.first}${o.last > o.first ? `~${o.last}` : ""}`).join(" / ")}`);
test("상자: 확실한 갈래는 alt 하나로 묶는다", () => {
  for (const [m, want] of [
    [[call("n > 1"), call("not (n > 1)")], ["alt n > 1=1 / 그 외=2"]],
    [[call("t = 1"), call("t = 2"), call("t = 그 외")], ["alt t = 1=1 / t = 2=2 / t = 그 외=3"]],
    [[call("회원"), call("회원 이고 쿠폰"), call("회원 이고 not (쿠폰)")], ["opt 회원=1~3", "alt 쿠폰=2 / 그 외=3"]],
    [[call("있음", "항목마다"), call("else", "항목마다")], ["loop 항목마다=1~2", "alt 있음=1 / 그 외=2"]],
    [[call("A"), call("그 외"), call("B"), call("not (B)")], ["alt A=1 / 그 외=2", "alt B=3 / 그 외=4"]],
    [[call("A"), call(), call("A")], ["opt A=1", "opt A=3"]],
    [[call(undefined, "L"), call("A", "L"), call("A")], ["loop L=1~2", "opt A=2", "opt A=3"]], // 반복의 경계에 걸친 조건
    [[call("A"), call("B", undefined, "b", "c"), call(undefined, undefined, "a", "c")], ["opt A=1~2", "opt B=2"]]
  ]) { assert.deepEqual(show(m), want); assert.deepEqual(unclear(m), [], want.join()); }
});
test("상자: 모호하면 고칠 frames 를 알려 주고, 그대로 넣으면 통과한다", () => {
  const g = m => ({ type: "sequence", name: "s", participants: ["a", "b", "c"].map(id => ({ id, name: id })), messages: m }), run_ = (d, o) => check({ project_root: fixture("shop-java"), model: "m", diagrams: [d] }, o);
  for (const [m, why, ways] of [[[call("카드"), call("계좌이체"), call("그 외")], /하나만 실행되는 갈래인지/, 2], [[call("있음"), call("없음")], /하나만 실행되는/, 2], [[call("회원", "쿠폰마다")], /어느 쪽이 바깥/, 2], [[call("있음"), call(), call("else")], /어느 조건의 나머지/, 0]]) {
    const e = run_(g(m)).errors; assert.match(e.join("\n"), why); assert.match(e.at(-1), /branch 와 loop 를 모두 지우고 frames 로/);
    const s = run_(g(m), { saved: true }); assert.deepEqual(s.errors, [], "저장된 정의는 그린다"); assert.match(s.warnings.join("\n"), why);
    const json = [...e.at(-1).matchAll(/"frames": (\[.*?\}\])(?= \/|\. )/g)].map(x => JSON.parse(x[1])); assert.equal(json.length, ways);
    for (const frames of json) assert.deepEqual(run_({ ...g(m.map(({ branch, loop, ...x }) => x)), frames }).errors, []);
    if (ways) assert.notDeepEqual(json[0], json[1]);
  }
  const card = [{ type: "alt", operands: [{ guard: "카드", first: 1, last: 1 }, { guard: "그 외", first: 2, last: 2 }] }];
  assert.match(run_({ ...g([call("카드"), call("else"), call("쿠폰")]), frames: card }).errors.join(), /메시지 3: branch '쿠폰' 은 frames 에 없어/); assert.match(run_({ ...g([call(undefined, "L")]), frames: [] }).errors.join(), /loop 'L' 은 frames 에 없어/);
  assert.deepEqual(dropped({ ...g([call("카드"), call("not (카드)")]), frames: card }), [], "frames 와 같은 내용이면 괜찮다");
});
test("활동: 분기 없이 갈라지면 거부하고, 분기 바로 뒤의 막대도 제 레인에 그린다", () => {
  const n = (id, kind, o) => ({ id, kind, name: `이름 ${id}`, assumed: true, ...o }), f = (from, to, guard) => ({ from, to, ...(guard ? { guard } : {}) }), act = (nodes, flows, o) => ({ type: "activity", name: "a", nodes, flows, ...o }), errs = g => check({ project_root: fixture("shop-java"), model: "m", diagrams: [g] }).errors.join("\n");
  const ends = [n("s", "start"), n("a", "action"), n("b", "action"), n("e", "end")];
  assert.match(errs(act(ends, [f("s", "a"), f("a", "b"), f("a", "e"), f("b", "e")])), /decision 을, 동시에 가면 fork/);
  assert.equal(errs(act([...ends, n("o", "object")], [f("s", "a"), f("a", "b"), f("a", "o"), f("o", "b"), f("b", "e")])), "", "객체 흐름은 갈래가 아니다");
  const nodes = [n("s", "start"), n("d", "decision"), n("k", "fork"), ...["a", "b", "c", "x"].map(i => n(i, "action")), n("j", "join"), n("e", "end")], flows = [f("s", "d"), f("d", "k", "예"), f("d", "x", "아니오"), ...["a", "b", "c"].flatMap(i => [f("k", i), f(i, "j")]), f("j", "e"), f("x", "e")];
  const lanes = [{ id: "p", name: "가" }, { id: "q", name: "나" }, { id: "r", name: "다" }], put = m => nodes.map(v => ({ ...v, lane: m[v.id] || "q" }));
  for (const g of [act(nodes, flows), act(put({ c: "r" }), flows, { lanes }), act(put({ a: "p", s: "p" }), flows, { lanes, lane_direction: "horizontal" })]) { assert.equal(errs(g), ""); assert.ok(arrange(g).flows.every(k => k.points.flat().every(Number.isFinite))); assert.deepEqual(overlaps(g), []); }
});
// ── 기능 블록 ──
const B1 = [{ name: "주문 접수", items: ["OrderController", "OrderServiceImpl"] }, { name: "재고 관리", role: "재고를 차감한다", items: ["StockService", "StockMapper"] }, { name: "결제 연동", items: ["com/shop/pay"] }];
const lines_ = g => g.messages.filter(m => m.type === "call").map(m => { const n = id => g.participants.find(p => p.id === id).name; return `${n(m.from)}>${n(m.to)}:${m.text}`; });
test("블록: 지정한 이름과 순서 그대로, 블록 안의 호출은 빼고 상자는 남긴다", () => {
  const r = run({ types: ["sequence"], entries: ["POST /orders"], blocks: B1 }), g = r.spec.diagrams[0]; assert.deepEqual(check(r.spec).errors, []); assert.deepEqual(overlaps(g), []);
  assert.deepEqual(g.participants.slice(1, 4).map(p => p.name), ["주문 접수", "재고 관리", "결제 연동"]); assert.match(g.participants[2].role, /^재고를 차감한다\r\ndecrease/);
  const l = lines_(g); assert.ok(l.includes("주문 접수>재고 관리:decrease") && l.includes("주문 접수>결제 연동:pay")); assert.ok(!l.some(x => /validate|createOrder|updateQuantity/.test(x)));
  const at = t => g.messages.findIndex(m => m.text === t) + 1, box = t => g.frames.find(f => f.operands.some(o => o.first <= at(t) && at(t) <= o.last)); assert.equal(box("decrease").type, "loop"); assert.equal(box("pay").type, "opt");
  assert.deepEqual(run({ types: "sequence", entries: "POST /orders", blocks: JSON.stringify(Object.fromEntries(B1.map(b => [b.name, b.items]))) }).spec.diagrams[0].messages, g.messages, "문자열로 보내도 같다");
});
test("블록: 여러 흐름도 한 장에, 함수가 파일보다 먼저, 잘못 적은 이름은 알린다", () => {
  const r = run({ types: ["sequence"], entries: ["POST /orders", "DELETE /orders/{id}", "GET /orders/all"], blocks: B1 }); assert.equal(r.spec.diagrams.length, 1); const g = r.spec.diagrams[0];
  assert.deepEqual(g.messages.filter(m => m.type === "request").map(m => m.text), ["POST /orders", "DELETE /orders/{id}", "GET /orders/all"]); assert.deepEqual(check(r.spec).errors, []); assert.deepEqual(overlaps(g), []); assert.equal(new Set(g.participants.map(p => p.id)).size, g.participants.length);
  const q = run({ types: ["sequence"], entries: ["POST /orders"], blocks: [{ name: "전체", items: ["com/shop"] }, { name: "차감", items: ["decrease()"] }, { name: "없음", items: ["NoSuch"] }] }); assert.ok(lines_(q.spec.diagrams[0]).includes("전체>차감:decrease")); assert.match(q.notes.join("\n"), /찾지 못한 이름: NoSuch/); assert.match(q.notes.join("\n"), /그리지 않은 블록: 없음/);
  assert.throws(() => run({ types: ["sequence"], blocks: B1 }), /entries 로 그릴 흐름/); assert.throws(() => run({ types: ["sequence"], entries: ["POST /orders"], blocks: [{ items: ["x"] }] }), /name 이 필요/); assert.throws(() => run({ types: ["sequence"], entries: ["POST /orders"], blocks: [{ name: "가", items: ["com", "RestTemplate", "OrderRepository"] }] }), /안에서 일어나 그릴 메시지가 없습니다/); assert.match(run({ types: ["sequence"], entries: ["POST /orders"], blocks: [{ name: "가", items: ["com"] }] }).notes.join(), /어느 블록에도 넣지 않은 함수.*OrderRepository\(save\)/);
});
test("블록: 긴 C 흐름도 자르지 않고 모두 담고, 한도를 넘으면 줄이는 방법을 알린다", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-test-")), n = 90, put = (k, f) => fs.writeFileSync(path.join(dir, "m.c"), `#include "io.h"\n${Array.from({ length: k }, (_, i) => `static int Step${i}(int a) {\n  return ${f}(a);\n}\n`).join("")}void Run(void) {\n${Array.from({ length: k }, (_, i) => `  Step${i}(1);\n`).join("")}}\n`);
  fs.writeFileSync(path.join(dir, "io.h"), "/** 값을 쓴다. */\nint Write(int a);\n"); fs.writeFileSync(path.join(dir, "io.c"), "#include \"io.h\"\nint Write(int a) {\n  return a + 1;\n}\n");
  const go = () => draft({ project_root: dir, types: ["sequence"], entries: ["Run"], blocks: [{ name: "단계", items: ["m.c"] }, { name: "입출력", items: ["io.c"] }] });
  try {
    put(n, "Write"); let g = go().spec.diagrams[0]; assert.equal(g.messages.filter(m => m.text === "Write").length, n); assert.equal(g.messages.filter(m => m.type === "return").length, n);
    put(200, "Write"); const r = go(); g = r.spec.diagrams[0]; assert.equal(r.spec.diagrams.length, 1); assert.equal(g.messages.filter(m => m.type === "return").length, 200); assert.match(r.notes.join(), /5000x5000\)에 다 들어가지 않아 그릴 때 \d장으로/);
    put(320, "Write"); assert.throws(go, /한 번에 그리기에는 많습니다: 메시지 64\d개/);
    put(3, "Write"); const { open } = require("../src/analyzer/project"), p = open(dir); assert.equal(p.startAt("Write()").fn.doc, "값을 쓴다.", "헤더에만 적은 설명"); assert.ok(!p.entries.some(e => e.label === "Write")); assert.equal(draft({ project_root: dir, types: ["activity"], entries: ["Step1"] }).spec.diagrams.length, 1, "진입점이 아닌 함수에서 시작");
  } finally { fs.rmSync(dir, { recursive: true }); }
});

// ── 크기 ──
const { pages, size, PAGE } = require("../src/pages"), { arrange: put_ } = require("../src/layout");
const long = (people, n, name = "") => { const messages = [], frames = []; for (let i = 0; messages.length < n; i++) { const a = `p${i % people}`, b = `p${(i + 1 + (i % 3)) % people}`; messages.push({ from: a, to: b, type: "call", text: `step${i}${name}` }, { from: b, to: a, type: "return", text: "ok" }); if (i % 4 === 1) frames.push({ type: "opt", operands: [{ guard: `조건 ${i}`, first: messages.length - 1, last: messages.length }] }); } return { type: "sequence", name: "긴 흐름", participants: Array.from({ length: people }, (_, i) => ({ id: `p${i}`, name: `블록 ${i}` })), messages, frames }; };
test("크기: 화면에 들어가면 한 장, 넘을 때만 나누고 빠지는 메시지가 없다", () => {
  const small = long(8, 120); assert.deepEqual(pages(small), [small]); assert.equal(pages({ type: "activity" }).length, 1);
  for (const [g, max] of [[long(8, 150), 2], [long(8, 600), 5], [long(30, 600), 5], [long(24, 80, "X".repeat(40)), 4]]) {
    const L = pages(g); assert.ok(L.length > 1 && L.length <= max, `${L.length}장`); assert.deepEqual(L.flatMap(p => p.messages.map(m => m.text)), g.messages.map(m => m.text)); assert.deepEqual(L.map(p => p.name), L.map((_, i) => `긴 흐름 (${i + 1}/${L.length})`));
    for (const p of L) { const s = size(put_(p)); assert.ok(s.w <= PAGE && s.h <= PAGE, `${s.w}x${s.h}`); assert.deepEqual(overlaps(p), []); assert.equal(p.messages.at(-1).type, "return", "호출과 응답 사이는 끊지 않는다"); assert.ok(!p.frames.some(f => /이어서/.test(f.operands[0].guard)), "상자를 끊지 않는다"); }
  }
});
test("크기: 흐름의 경계에서 먼저 나누고, 끊을 수밖에 없는 상자는 이어진다고 적는다", () => {
  const a = long(6, 100), b = long(6, 110), start = t => ({ from: "p0", to: "p1", type: "request", text: t }), g = { ...a, messages: [start("흐름 1"), ...a.messages, start("흐름 2"), ...b.messages], frames: [] };
  assert.deepEqual(pages(g).map(p => p.messages[0].text), ["흐름 1", "흐름 2"]);
  const w = { ...long(6, 320), frame: "전체 흐름", frames: [{ type: "loop", operands: [{ guard: "전체", first: 1, last: 320 }] }, { type: "alt", operands: [{ guard: "가", first: 3, last: 200 }, { guard: "그 외", first: 201, last: 318 }] }], notes: [{ target: "m250", text: "메모" }, { target: "p1", text: "참여자" }, { text: "전체" }] }, L = pages(w);
  assert.equal(L.length, 3); assert.deepEqual(L.map(p => p.frames[0].operands[0].guard), ["전체", "전체 (이어서)", "전체 (이어서)"]); assert.deepEqual(L.map(p => p.frames[1].operands.map(o => o.guard)), [["가"], ["가 (이어서)", "그 외"], ["그 외 (이어서)"]]);
  assert.deepEqual(L.map(p => p.notes.length), [2, 0, 1]); const m = +L[2].notes[0].target.slice(1); assert.equal(L[2].messages[m - 1].text, w.messages[249].text); for (const p of L) { assert.deepEqual(overlaps(p), []); assert.ok(p.frames.every(f => f.operands.every(o => o.first >= 1 && o.last <= p.messages.length))); }
});
test("크기: 메시지 사이는 30픽셀, 폭을 넓히는 긴 인자는 줄이고 전체는 설명란에 남긴다", () => {
  const args = "pContext, pConfiguration, uiTimeoutMilliseconds, pResultBuffer", g = put_({ type: "sequence", name: "a", participants: [{ id: "a", name: "가" }, { id: "b", name: "나" }], messages: [{ from: "a", to: "b", type: "call", text: "RegisterPeer", args }, { from: "b", to: "a", type: "return", text: "ok" }, { from: "a", to: "b", type: "call", text: "Close", args: "pContext" }], frames: [] });
  assert.deepEqual(g.messages.map(m => m.y - g.messages[0].y), [0, 30, 60]); assert.match(g.messages[0].args, /^pContext, .*…$/); assert.equal(g.messages[0].allArgs, args); assert.equal(g.messages[2].args, "pContext"); assert.ok(g.participants[1].cx - g.participants[0].cx < 300);
});

// ── 오류 검사 상자와 부수적인 호출 ──
const { plain, faulty } = require("../src/tidy");
test("정리: 성공 확인과 오류만 적는 갈래를 코드의 모양으로 가려낸다", () => {
  for (const s of ["APP_OK == eError", "eError == APP_OK", "(S_OK == hr)", "SUCCEEDED(hr)", "Status::OK == s", "not (APP_OK != eError)", "APP_OK == eError && ERROR_SUCCESS == p->iCode"]) assert.equal(plain(s), "", s);
  for (const s of ["APP_OK != eError", "not (APP_OK == eError)", "count == 0", "eType == TYPE_BOOK", "APP_OK == a || b", "bOk", "NULL != pUser", "LOOKUP == x", "not (0 <= iSocket)", "APP_OK == a or b"]) assert.equal(plain(s), undefined, s);
  assert.equal(plain("(APP_OK == eError) && (NULL != pName)"), "NULL != pName"); assert.equal(plain("(i < n) && (APP_OK == e) && f(a && b)"), "i < n && f(a && b)"); assert.equal(plain("result == Code.SUCCESS and order.paid"), "order.paid");
  for (const s of ["{ eError = APP_ERR_ARGUMENT; }", "return NULL;", "return -1;", "p->iStatus = STATUS_BAD_INPUT; return STATUS_BAD_INPUT;", "throw new IllegalStateException();", "e = ErrorCode.INVALID;"]) assert.ok(faulty(s), s);
  for (const s of ["eError = APP_OK;", "bUsed = true;", "return 0;", "return pUser;", "code = NO_ERROR;", "if (a) { e = APP_ERR_X; }", "/* 할 일 없음 */", "a == APP_ERR_X;"]) assert.ok(!faulty(s), s);
});
test("정리: 성공 흐름의 상자만 빠지고 실패 처리와 갈래는 남으며, skip 은 안쪽 호출까지 뺀다", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-test-"));
  fs.writeFileSync(path.join(dir, "io.c"), "int Send(int a) {\n  WriteLog(a);\n  return a;\n}\nint Undo(int a) {\n  return a;\n}\nint Retry(int a) {\n  return a;\n}\n");
  fs.writeFileSync(path.join(dir, "log.c"), "/** 기록을 남긴다. */\nvoid WriteLog(int a) {\n  Flush(a);\n}\n"); fs.writeFileSync(path.join(dir, "disk.c"), "void Flush(int a) {\n  a++;\n}\n");
  fs.writeFileSync(path.join(dir, "main.c"), `int Run(int *p) {
  int e = APP_OK;
  if (NULL == p) {
    e = APP_ERR_ARGUMENT;
  } else {
    e = Send(1);
    WriteLog(1);
  }
  if (APP_OK == e) {
    e = Send(2);
    WriteLog(2);
  }
  if ((APP_OK == e) && (*p > 3)) {
    e = Send(3);
    WriteLog(3);
  }
  if (APP_OK == e) {
    e = Send(4);
  } else {
    e = Retry(4);
  }
  if (APP_OK != e) {
    Undo(1);
  }
  return e;
}
`);
  const go = o => draft({ project_root: dir, types: ["sequence"], entries: ["Run"], blocks: [{ name: "실행", items: ["main.c"] }, { name: "전송", items: ["io.c"] }, { name: "기록", items: ["log.c"] }, { name: "디스크", items: ["disk.c"] }], ...o }), boxes = r => r.spec.diagrams[0].frames.map(f => `${f.type}:${f.operands.map(o => o.guard).join("/")}`), calls = r => r.spec.diagrams[0].messages.filter(m => m.type === "call").map(m => m.text);
  try {
    const all = go({ all_checks: true }), r = go({}), s = go({ skip: ["WriteLog()", "NoSuch"] });
    assert.deepEqual(boxes(all), ["opt:not (NULL == p)", "opt:APP_OK == e", "opt:(APP_OK == e) && (*p > 3)", "alt:APP_OK == e/그 외", "opt:APP_OK != e"]); assert.doesNotMatch(all.notes.join(), /그리지 않았습니다/);
    assert.deepEqual(boxes(r), ["opt:*p > 3", "alt:APP_OK == e/그 외", "opt:APP_OK != e"]); assert.deepEqual(calls(r), calls(all)); assert.match(r.notes.join("\n"), /오류 검사만 하는 상자 2개/); assert.match(r.notes.join("\n"), /여러 번 부르는 함수: Send 4번, WriteLog 4번\(기록을 남긴다\.?\)/);
    assert.deepEqual(calls(s), ["Send", "Send", "Send", "Send", "Retry", "Undo"]); assert.match(s.notes.join("\n"), /skip 으로 뺀 호출: WriteLog 4번/); assert.match(s.notes.join("\n"), /skip 에 적었지만 소스에서 찾지 못한 이름: NoSuch/); for (const x of [all, r, s]) { assert.deepEqual(check(x.spec).errors, []); assert.deepEqual(overlaps(x.spec.diagrams[0]), []); }
  } finally { fs.rmSync(dir, { recursive: true }); }
});
// 무작위 if / else if / else 를 만들어, 상자가 뜻하는 호출과 코드가 실행하는 호출을 모든 조건 조합으로 비교합니다. e 는 오류 값이고 참이면 성공입니다.
for (const lang of ["c", "py"]) test(`정리: 무작위 조건문에서 상자가 뜻하는 호출과 코드가 실행하는 호출이 같다 (${lang})`, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-test-")), V = ["aa", "bb", "cc", "e"], bad = [], py = lang === "py", N = 120; let seed = 11; const rnd = n => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  let no = 0; const v3 = () => V[rnd(3)], cond = () => [v3(), `!${v3()}`, "APP_OK == e", "APP_OK == e", "APP_OK != e", `${v3()} && ${v3()}`, `(APP_OK == e) && (${v3()})`, `${v3()} || ${v3()}`][rnd(8)], call = () => ({ call: no++ });
  const block = d => Array.from({ length: 1 + rnd(2) }, () => { const k = rnd(d > 2 ? 3 : 6); if (k < 2) return [{ text: "x = 1" }, { text: "e2 = APP_ERR_X" }][k]; if (k === 2) return call(); const arms = [{ if: cond(), body: block(d + 1) }]; for (let i = rnd(3); i > 0; i--) arms.push({ if: cond(), body: block(d + 1) }); if (rnd(2)) arms.push({ body: block(d + 1) }); return { arms }; });
  const pad = n => "    ".repeat(n), word = s => s.replace(/!(?!=)/g, "not ").replace(/&&/g, "and").replace(/\|\|/g, "or");
  const show = (B, n) => B.map(s => (s.arms ? s.arms.map((a, i) => { const head = a.if ? `${i ? (py ? "elif " : "else if ") : "if "}${py ? word(a.if) : `(${a.if})`}` : "else", one = !py && a.body.length === 1 && a.body[0].call !== undefined && a.body[0].call % 3 === 0; return one ? `${pad(n)}${head} Do${a.body[0].call}(1);` : `${pad(n)}${head}${py ? ":" : " {"}\n${show(a.body, n + 1)}${py ? "" : `\n${pad(n)}}`}`; }).join("\n") : `${pad(n)}${s.text || `${py ? "work." : ""}Do${s.call}(1)`}${py ? "" : ";"}`)).join("\n");
  const js = s => s.replace(/\bnot \(/g, "!(").replace(/\bnot /g, "!").replace(/\band\b/g, "&&").replace(/\bor\b/g, "||").replace(/APP_OK (==|!=) e\b|\be (==|!=) APP_OK/g, (_, a, b) => ((a || b) === "==" ? "e" : "(!e)")), fn = s => new Function(...V, `return !!(${js(s)});`);
  const walk = (B, v, out) => { for (const s of B) if (s.call !== undefined) out.push(`Do${s.call}`); else if (s.arms) { const a = s.arms.find(a => !a.if || fn(a.if)(...v)); if (a && a.if && !py && plain(a.if) !== "" && a.body.some(x => /ERR/.test(x.text)) && !a.body.some(x => x.arms)) out.wrong = true; if (a) walk(a.body, v, out); } return out; };
  const F = Array.from({ length: N }, () => [call(), ...block(0)]), main = `main.${lang}`, io = `work.${lang}`;
  fs.writeFileSync(path.join(dir, main), (py ? "import work\n\n" : "") + F.map((b, i) => (py ? `def Run${i}(aa, bb, cc, e):\n${show(b, 1)}\n` : `void Run${i}(int aa, int bb, int cc, int e) {\n${show(b, 1)}\n}\n`)).join("\n")); fs.writeFileSync(path.join(dir, io), Array.from({ length: no }, (_, i) => (py ? `def Do${i}(a):\n    a += 1\n` : `void Do${i}(int a) {\n  a++;\n}\n`)).join("\n"));
  try {
    F.forEach((b, i) => { for (const all_checks of [true, false]) {
      const g = draft({ project_root: dir, types: ["sequence"], entries: [`Run${i}`], all_checks, blocks: [{ name: "실행", items: [main] }, { name: "일", items: [io] }] }).spec.diagrams[0], boxes = g.frames.map(f => f.operands.map(o => ({ ...o, run: o.guard === "그 외" ? () => true : fn(o.guard) })));
      for (let n = 0; n < 16; n++) {
        const v = V.map((_, k) => !!(n & (1 << k))); if (!all_checks && !v[3]) continue; // 정리한 그림은 성공한 흐름만 비교합니다.
        const real = walk(b, v, []); if (!all_checks && real.wrong) continue;
        const drawn = g.messages.filter((m, j) => m.type === "call" && boxes.every(x => { const at = x.findIndex(o => o.first <= j + 1 && j + 1 <= o.last); return at < 0 || (x[at].run(...v) && !x.slice(0, at).some(o => o.run(...v))); })).map(m => m.text); // alt 는 위에서부터 처음 맞는 갈래 하나
        if (String(real) !== String(drawn)) { bad.push(`Run${i} ${all_checks} ${v}: 코드 ${real} / 그림 ${drawn}\n${show(b, 0)}\n${JSON.stringify(g.frames)}`); break; }
      }
    } });
    assert.equal(bad.length, 0, `${bad.length}/${N * 2}\n${bad.sort((a, b) => a.length - b.length).slice(0, 3).join("\n---\n")}`);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

// ── 화면 크기: 시퀀스가 아닌 종류는 나누지 않고 알립니다 ──
const { tooBig } = require("../src/pages");
test("화면 크기: 시퀀스가 아닌 그림이 화면을 넘으면 크기와 넘는 쪽을 알린다", () => {
  const word = "매우길게적은상태의이름과설명", fan = n => ({ type: "state", name: "퍼짐", states: Array.from({ length: n + 1 }, (_, i) => ({ id: `s${i}`, name: `${word}${word}${i}` })), transitions: Array.from({ length: n }, (_, i) => ({ from: "s0", to: `s${i + 1}`, event: `${word}${i}` })) });
  const a = put_(fan(23)), s = size(a); assert.ok(s.w > PAGE && s.h < PAGE, JSON.stringify(s)); assert.match(tooBig(a), /'퍼짐' 은 크기가 \d+x\d+ .*오른쪽 부분은/); assert.doesNotMatch(tooBig(a), /아래쪽/); assert.equal(pages(fan(23)).length, 1);
  assert.equal(tooBig(put_(fan(3))), "");
  const row = { type: "collaboration", name: "한 줄", participants: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `참여자${i}` })), messages: Array.from({ length: 9 }, (_, i) => ({ from: `p${i}`, to: `p${i + 1}`, type: "call", text: "requestSomethingWithAVeryLongName", args: "firstArgument, secondArgument, thirdArgument, fourthArgument, fifthArgument" })) };
  assert.match(tooBig(put_(row)), /StarUML 화면\(5000x5000\)을 넘습니다/);
  for (const g of require("./all-items").diagrams) if (g.type !== "sequence") { const x = put_(g), z = size(x); assert.equal(tooBig(x), "", g.name); assert.ok(z.w > 100 && z.h > 100, `${g.name} ${JSON.stringify(z)}`); }
});
test("협력 초안: skip 이 적용되고, 시퀀스와 함께 그려도 뺀 호출을 두 번 세지 않는다", () => {
  const files = { "main.c": "void Run(int a) {\n  if (APP_OK == a) {\n    WriteLog(1);\n    Work(1);\n  }\n  WriteLog(2);\n}\n", "log.c": "void WriteLog(int a) {\n  a++;\n}\n", "work.c": "void Work(int a) {\n  a++;\n}\n" };
  const make = types => project(files, d => draft({ project_root: d, types, entries: ["Run"], skip: ["WriteLog"] })), notes = r => r.notes.join("\n");
  const both = make(["sequence", "collaboration"]), one = make(["collaboration"]);
  for (const r of [both, one]) { assert.match(notes(r), /skip 으로 뺀 호출: WriteLog 2번/); assert.match(notes(r), /협력 'Run.*응답과 조건·반복 1개는/); const c = r.spec.diagrams.at(-1); assert.equal(c.type, "collaboration"); assert.deepEqual(c.messages.map(m => m.text).slice(1), ["Work"]); }
  assert.match(notes(both), /오류 검사만 하는 상자 1개/); assert.doesNotMatch(notes(one), /오류 검사만|all_checks|시퀀스 '/); // 협력에는 상자가 없어 권할 것이 없습니다.
});
