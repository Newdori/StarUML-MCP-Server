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
test("대상 고르기: 진입점, 클래스 이름, 장 수 제한", () => {
  assert.deepEqual(run({ types: ["class"], classes: ["order", "OrderService"] }).spec.diagrams[0].classes.map(c => c.name).sort(), ["Order", "OrderService"]);
  const r = run({ types: ["sequence"], max_diagrams: 1 }); assert.equal(r.spec.diagrams.length, 1); assert.match(r.excluded.join(), /entries 로 고르거나/);
  assert.throws(() => run({ types: ["class"], classes: ["없음"] }), /클래스를 찾지 못했습니다: 없음/); assert.throws(() => run({ types: ["usecase"], entries: ["없음"] }), /진입점을 찾지 못했습니다/); assert.throws(() => run({}), /types/);
});

const rim = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]];
const owner = (g, id) => ((g.classes || []).find(c => [...(c.ports || []), ...(c.parts || [])].some(p => p.id === id)) || {}).id;
const within = (g, id, x) => (g.relations || []).some(r => r.type === "connector" && r.label && x.t.includes(r.label) && owner(g, r.from) === id && owner(g, r.to) === id); // 클래스 안의 연결선 이름. 그 클래스에서 나가는 선은 테두리 밖만 그려지므로 겹치지 않습니다.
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
      if (f.h <= 0 || f.operands.some(o => o.h < 30)) bad.push(`상자 ${n + 1} 의 높이가 모자람`);
      a.frames.slice(n + 1).forEach((q, k) => { const inside = q.x > f.x && q.x + q.w < f.x + f.w && q.y > f.y && q.y + q.h < f.y + f.h; if (hit(f, q) && !inside) bad.push(`상자 ${n + 1} 과 ${n + k + 2} 가 어긋나게 겹침`); });
    });
    if (a.outline) lines.push({ from: "sd", pts: rim(a.outline) });
  } else {
    [...(a.nodes || []), ...(a.classes || []), ...(a.usecases || []), ...(a.actors || [])].forEach(n => { box.set(n.id, n); if (n.text) labels.push({ t: n.name, ...n.text }); });
    (a.flows || a.relations || a.links).forEach(l => { lines.push({ pts: l.points, from: l.from, to: l.to }); if (l.guard) lab(l.label, guardText(l.guard)); if (g.type === "class") { lab(l.labelAt, `-${l.label}`); lab(l.multAt, l.multiplicity); } if (g.type === "usecase" && l.label) lab(l.label, `<<${l.type}>>`); });
    if (g.type === "activity") (a.lanes || []).forEach((l, k) => {
      lines.push({ from: l.name, pts: rim(l), lane: true });
      for (const n of a.nodes) if (["fork", "join"].includes(n.kind) && hit(n, l)) { // 막대는 이어진 노드가 있는 레인까지만 넘어갑니다.
        const at = a.nodes.filter(x => x.id === n.id || a.flows.some(f => (f.from === n.id && f.to === x.id) || (f.to === n.id && f.from === x.id))).filter(x => x.id !== n.id).map(x => a.lanes.findIndex(q => hit(x, q))); if (k < Math.min(...at) || k > Math.max(...at)) bad.push(`막대 ${n.id} 가 상관없는 레인 '${l.name}' 까지 뻗음`);
      }
    });
    if (a.boundary) { lines.push({ from: "경계", pts: rim(a.boundary) }); labels.push({ t: a.boundary.name, x: a.boundary.x + a.boundary.w - textWidth(a.boundary.name) - 6, y: a.boundary.y + 4, w: textWidth(a.boundary.name), h: LABEL_H }); }
    (a.classes || []).forEach(c => { (c.ports || []).forEach(p => lab(p.nameAt, p.name)); });
    (a.relations || []).filter(l => l.viaPoints).forEach(l => lines.push({ from: l.from, to: l.via, pts: l.viaPoints }));
  }
  (a.notes || []).forEach((n, i) => { for (const [id, b] of box) if (hit(n, b)) bad.push(`메모 ${i + 1} 이 ${id} 와 겹침`); for (const l of lines) if (segments(l.pts).some(s => crosses(s[0], s[1], n))) bad.push(`메모 ${i + 1} 이 선 ${l.from}→${l.to || ""} 을 가림`); for (const x of labels) if (hit(n, x)) bad.push(`메모 ${i + 1} 이 '${x.t}' 을 가림`); });
  if (g.type === "class" || g.type === "activity") for (const l of lines) if (segments(l.pts).some(([p, q]) => p[0] !== q[0] && p[1] !== q[1])) bad.push(`선 ${l.from}→${l.to} 이 비스듬함`);
  for (const l of lines) for (const [id, b] of box) if (!(l.lane && ["fork", "join"].includes(b.kind)) && ![l.from, l.to].some(e => e === id || owner(g, e) === id) && segments(l.pts).some(s => crosses(s[0], s[1], { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 }))) bad.push(`선 ${l.from}→${l.to} 이 ${id} 를 가로지름`);
  labels.forEach((x, i) => { for (const [id, b] of box) if (hit(x, b) && !within(g, id, x)) bad.push(`'${x.t}' 이 도형 ${id} 와 겹침`); for (const l of lines) if (![l.from, l.to].some(e => within(g, e, x)) && segments(l.pts).some(s => crosses(s[0], s[1], x))) bad.push(`'${x.t}' 이 선 ${l.from || ""}→${l.to || ""} 과 겹침`); labels.slice(i + 1).forEach(y => { if (hit(x, y)) bad.push(`'${x.t}' 과 '${y.t}' 겹침`); }); });
  return bad;
}
for (const d of DIRS) test(`가독성: ${d}`, () => { const r = draft({ project_root: fixture(d), types: ALL, detail: "both", max_diagrams: 10 }); for (const g of r.spec.diagrams) assert.deepEqual(overlaps(g), [], g.name); });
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
  assert.deepEqual(spec.diagrams.map(g => needs(arrange(g))), [true, true, true, true, false]);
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
