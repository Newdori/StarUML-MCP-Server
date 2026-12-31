"use strict";
const test = require("node:test"), assert = require("node:assert"), { draft, refine, report } = require("../src/draft"), { check } = require("../src/validate"), { arrange, crosses, hit, segments, textWidth, guardText, LABEL_H } = require("../src/layout"), { fixture } = require("./helpers");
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

// 가독성: 라벨이 도형, 선, 다른 라벨에 가리지 않고 선이 도형을 가로지르지 않아야 함
function overlaps(g) {
  const a = arrange(g), bad = [], box = new Map(), lines = [], labels = [];
  const lab = (c, t) => { if (c) labels.push({ t, x: c[0] - textWidth(t) / 2, y: c[1] - LABEL_H / 2, w: textWidth(t), h: LABEL_H }); };
  if (g.type === "sequence") {
    a.participants.forEach(p => lines.push({ pts: [[p.cx, 80], [p.cx, a.bottom]] })); const X = new Map(a.participants.map(p => [p.id, p.cx]));
    a.messages.forEach((m, i) => { if (m.from !== m.to) lines.push({ pts: [[X.get(m.from), m.y], [X.get(m.to), m.y]] }); lab(m.label, `${i + 1}${m.loop ? ` *[${m.loop}]` : ""}${m.branch ? ` [${m.branch}]` : ""} : ${m.text}${m.type === "call" ? `(${m.args || ""})` : ""}`); });
  } else {
    [...(a.nodes || []), ...(a.classes || []), ...(a.usecases || []), ...(a.actors || [])].forEach(n => { box.set(n.id, n); if (n.text) labels.push({ t: n.name, ...n.text }); });
    (a.flows || a.relations || a.links).forEach(l => { lines.push({ pts: l.points, from: l.from, to: l.to }); if (l.guard) lab(l.label, guardText(l.guard)); if (g.type === "class") { lab(l.labelAt, `-${l.label}`); lab(l.multAt, l.multiplicity); } if (g.type === "usecase" && l.label) lab(l.label, `<<${l.type}>>`); });
  }
  if (g.type === "class" || g.type === "activity") for (const l of lines) if (segments(l.pts).some(([p, q]) => p[0] !== q[0] && p[1] !== q[1])) bad.push(`선 ${l.from}→${l.to} 이 비스듬함`);
  for (const l of lines) for (const [id, b] of box) if (id !== l.from && id !== l.to && segments(l.pts).some(s => crosses(s[0], s[1], { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 }))) bad.push(`선 ${l.from}→${l.to} 이 ${id} 를 가로지름`);
  labels.forEach((x, i) => { for (const [id, b] of box) if (hit(x, b)) bad.push(`'${x.t}' 이 도형 ${id} 와 겹침`); for (const l of lines) if (segments(l.pts).some(s => crosses(s[0], s[1], x))) bad.push(`'${x.t}' 이 선 ${l.from || ""}→${l.to || ""} 과 겹침`); labels.slice(i + 1).forEach(y => { if (hit(x, y)) bad.push(`'${x.t}' 과 '${y.t}' 겹침`); }); });
  return bad;
}
for (const d of DIRS) test(`가독성: ${d}`, () => { const r = draft({ project_root: fixture(d), types: ALL, detail: "both", max_diagrams: 10 }); for (const g of r.spec.diagrams) assert.deepEqual(overlaps(g), [], g.name); });
test("가독성: AI 가 다듬은 긴 한글 이름", () => {
  const r = run({ types: ALL, detail: "both" }), long = " 아주 긴 이름을 붙인 경우";
  for (const g of r.spec.diagrams) { [...(g.nodes || []), ...(g.usecases || [])].forEach(n => { if (!["start", "end"].includes(n.kind)) n.name = `이름 ${n.id}${long}`; }); (g.messages || []).forEach(m => { if (m.branch) m.branch = `조건${long}`; if (m.loop) m.loop = `반복${long}`; }); assert.deepEqual(overlaps(g), [], g.name); }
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
  const s = run({ types: ALL, entries: ["POST /orders"] }).spec, before = JSON.stringify(s), n = t => s.diagrams.findIndex(g => g.type === t) + 1, seq = s.diagrams[n("sequence") - 1], k = seq.messages.findIndex(m => m.branch) + 1, act = s.diagrams[n("activity") - 1].nodes.find(x => x.kind === "decision"), cls = s.diagrams[n("class") - 1].classes.find(c => c.name === "PaymentClient");
  const r = refine(s, { [`${n("sequence")}.M${k}`]: "선결제 주문", [`${n("activity")}.${act.id}`]: "주문 항목이 비었는가?", [`${n("usecase")}.title`]: "주문 유스케이스", "9.m1": "없음" }, [`${n("class")}.${cls.id}`, `${n("sequence")}.m999`]), g = i => r.spec.diagrams[n(i) - 1];
  assert.equal(g("sequence").messages[k - 1].branch, "선결제 주문"); assert.equal(g("activity").nodes.find(x => x.id === act.id).name, "주문 항목이 비었는가?"); assert.equal(g("usecase").name, "주문 유스케이스");
  assert.ok(!g("class").classes.some(c => c.name === "PaymentClient")); assert.ok(g("class").relations.every(x => x.from !== cls.id && x.to !== cls.id)); assert.deepEqual(r.ignored, ["9.m1", `${n("sequence")}.m999`]);
  assert.deepEqual(check(r.spec).errors, []); assert.equal(JSON.stringify(s), before, "원래 초안은 그대로여야 다시 다듬을 수 있음");
});
test("다듬기: 여러 형식의 labels 와 안내에 나온 번호를 모두 받아들인다", () => {
  const s = run({ types: ALL, entries: ["POST /orders"] }).spec, ids = [...report({ spec: s, notes: [], excluded: [] }, "D1").matchAll(/^ {2}(\d+\.\S+) (?:액터|유스케이스|작업|분기): /gm)].map(m => m[1]); assert.ok(ids.length > 5);
  for (const labels of [Object.fromEntries(ids.map(i => [i, "새 이름"])), JSON.stringify(Object.fromEntries(ids.map(i => [i, "새 이름"]))), ids.map(id => ({ id, text: "새 이름" }))]) assert.deepEqual(refine(s, labels).ignored, []);
  assert.deepEqual(refine(s, "그냥 글").ignored, ["labels (JSON 형식이 아님)"]); assert.deepEqual(refine(s, undefined, undefined).spec, s);
});
