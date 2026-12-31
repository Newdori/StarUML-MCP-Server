"use strict";
const test = require("node:test"), assert = require("node:assert"), { check } = require("../src/validate"), { fixture } = require("./helpers");
const base = d => ({ project_root: fixture("shop-java"), model: "m", diagrams: [d] }), J = "src/main/java/com/shop/order/";
const err = d => check(base(d)).errors.join("\n");
const seq = m => ({ type: "sequence", name: "s", participants: [{ id: "a", name: "A" }, { id: "b", name: "B" }], messages: [{ from: "a", to: "b", type: "call", ...m }] });

test("시퀀스 근거 검사", () => {
  assert.equal(err(seq({ text: "createOrder", source: J + "OrderController.java:19" })), "");
  assert.match(err(seq({ text: "makeOrder", source: J + "OrderController.java:19" })), /없는 이름/);
  assert.match(err(seq({ text: "createOrder", source: J + "OrderController.java:5" })), /19번 줄에 있습니다|근처에/);
  assert.match(err(seq({ text: "createOrder", source: "../../../package.json:1" })), /프로젝트 안에 파일이 없습니다/);
  assert.match(err(seq({ text: "createOrder" })), /source/);
  assert.deepEqual(check(base(seq({ text: "x", assumed: true }))).assumed, ["s 메시지 1"]);
});
test("활동 구조 검사", () => {
  const n = (id, kind) => ({ id, kind, name: id, assumed: true }), a = (nodes, flows) => err({ type: "activity", name: "a", nodes, flows });
  assert.equal(a([n("s", "start"), n("x", "action"), n("e", "end")], [{ from: "s", to: "x" }, { from: "x", to: "e" }]), "");
  assert.match(a([n("s", "start"), n("x", "action"), n("e", "end")], [{ from: "s", to: "e" }]), /갈 수 없는/);
  assert.match(a([n("s", "start"), n("d", "decision"), n("e", "end")], [{ from: "s", to: "d" }, { from: "d", to: "e" }]), /2개 이상/);
  assert.match(a([n("x", "action")], [{ from: "x", to: "x" }]), /start 노드/);
});
test("클래스 구성원과 관계 검사", () => {
  const c = (over, rel) => err({ type: "class", name: "c", classes: [{ id: "1", name: "OrderServiceImpl", source: J + "OrderServiceImpl.java:4", ...over }, { id: "2", name: "OrderService", kind: "interface", source: J + "OrderService.java:3" }], relations: rel || [] });
  assert.equal(c({ operations: [{ name: "createOrder" }] }, [{ type: "realization", from: "1", to: "2", source: J + "OrderServiceImpl.java:4" }]), "");
  assert.match(c({ operations: [{ name: "shipOrder" }] }), /shipOrder/); assert.match(c({}, [{ type: "knows", from: "1", to: "2" }]), /type 은/);
});
test("상태 검사", () => {
  const A = { assumed: true }, s = (id, kind, o) => ({ id, kind, ...(["state", "submachine"].includes(kind) ? { name: id, ...A } : {}), ...o }), t = (from, to, o) => ({ from, to, ...o }), ok = [s("i", "start"), s("a", "state"), s("b", "state"), s("c", "state", { in: "b" }), s("e", "end")], T = [t("i", "a"), t("a", "b", A), t("b", "e")];
  const e = (more = [], trans = [], base = ok) => err({ type: "state", name: "s", states: [...base, ...more], transitions: [...T, ...trans] });
  assert.equal(e([s("h", "history", { in: "b" })], [t("a", "h"), t("a", "a", { event: "수정", ...A }), t("a", "c", A)]), "");
  assert.match(e([], [], ok.slice(1)), /시작 위치/); assert.match(e([s("k", "start")]), /start 가 둘 이상/); assert.match(e([], [t("i", "b")]), /나가는 전이는 하나/); assert.match(e([], [t("b", "a")]), /source/); assert.match(e([], [t("b", "c", A)]), /바깥 상태와 그 안의/);
  assert.match(e([s("h", "history")]), /in 에 바깥/); assert.match(e([s("q", "choice")], [t("a", "q"), t("q", "b", { guard: "x" }), t("q", "e")]), /choice 'q'/); assert.match(e([s("q", "junction")], [t("q", "q")]), /이을 수 없습니다/); assert.match(e([s("z", "state", { in: "e" })]), /바깥 state/); assert.match(e([s("y", "state", { in: "z" }), s("z", "state", { in: "y" })]), /서로를/); assert.match(e([], [t("e", "a")]), /이을 수 없습니다/); assert.match(e([s("f", "fork")], [t("a", "f"), t("f", "b")]), /fork 'f'/);
});
test("컴포넌트와 배치 검사", () => {
  const A = { assumed: true }, el = (id, kind, o) => ({ id, kind, name: id, ...A, ...o }), r = (type, from, to) => ({ type, from, to, ...A }), base = [el("a", "component", { ports: [{ id: "p", name: "p" }] }), el("b", "component", { ports: [{ id: "q", name: "q" }] }), el("i", "interface"), el("k", "package"), el("c", "component", { in: "k" })];
  const e = (more = [], rel = [], type = "component") => err({ type, name: "c", elements: [...base, ...more], relations: rel });
  assert.equal(e([], [r("connector", "p", "q"), r("realization", "a", "i"), r("dependency", "a", "c")]), ""); assert.equal(e([el("n", "node"), el("x", "node_instance", { classifier: "n" }), el("y", "component_instance", { in: "x" }), el("z", "component_instance")], [r("link", "x", "z")], "deployment"), "");
  assert.match(e([el("n", "node")]), /deployment 다이어그램/); assert.match(e([el("d", "component", { in: "a" })]), /package, node, node_instance/); assert.match(e([el("d", "component", { classifier: "a" })]), /classifier/); assert.match(e([el("d", "interface", { ports: [{ id: "v", name: "v" }] })]), /ports 와 parts/);
  assert.match(e([], [r("link", "a", "b")]), /이을 수 없는/); assert.match(e([], [r("realization", "a", "b")]), /이을 수 없는/); assert.match(e([], [r("dependency", "k", "c")]), /바깥 항목과 그 안의/); assert.match(e([], [r("aggregation", "a", "b")]), /type 은/); assert.match(e([], [r("connector", "p", "a")]), /포트끼리/);
  assert.match(err({ type: "component", name: "c", elements: [{ id: "i", kind: "interface", name: "OrderRepo", source: J + "OrderService.java:3" }] }), /OrderRepo/); // 인터페이스는 소스에 있는 이름이어야 함
});
test("협력 검사", () => {
  const spec = check(base({ ...seq({ caption: "주문 접수", text: "createOrder", loop: "항목마다", branch: "재고 있음", source: J + "OrderController.java:19" }), type: "collaboration" })); assert.deepEqual(spec.errors, []); assert.deepEqual(spec.warnings, []); assert.match(spec.traced.join(), /'주문 접수' = createOrder/);
  const c = o => err({ ...seq({ text: "createOrder", source: J + "OrderController.java:19" }), type: "collaboration", ...o }); assert.equal(c({ frame: "주문" }), ""); assert.match(c({ frames: [] }), /frames/); assert.match(c({ messages: [{ from: "a", to: "b", type: "call", text: "주문 생성", assumed: true }] }), /메서드명 하나/); assert.match(c({ notes: [{ text: "x", target: "m9" }] }), /m9/);
});
test("유스케이스와 저장 경로 검사", () => {
  const u = links => err({ type: "usecase", name: "u", actors: [{ id: "a", name: "고객" }], usecases: [{ id: "u", name: "주문한다", assumed: true }], links });
  assert.equal(u([{ type: "association", from: "a", to: "u", assumed: true }]), ""); assert.match(u([{ type: "include", from: "a", to: "u", assumed: true }]), /이을 수 없는/);
  assert.match(check({ ...base(seq({ text: "x", assumed: true })), save_as: "a.uml" }).errors.join(), /절대경로/); assert.match(check({}).errors.join(), /project_root/);
});
test("가상 환경 경로는 Windows 경로로 적으라고 안내", { skip: process.platform !== "win32" }, async () => {
  const { isFullPath } = require("../src/paths"), { CALL } = require("../src/server");
  assert.deepEqual(["C:\\a", "c:/a", "\\\\server\\a", "/sessions/x/mnt/a", "/c/a", "a\\b", "C:", undefined].map(isFullPath), [true, true, true, false, false, false, false, false]);
  await assert.rejects(async () => CALL.project_scan({ project_root: "/sessions/x/mnt/a" }), /Windows 경로/);
  assert.match((await CALL.staruml_export({ output_dir: "/sessions/x" })).text, /Windows 경로/);
});
test("스펙의 문구(caption): 메서드로 근거를 대고, 코드에 없으면 추정으로", () => {
  const src = { source: J + "OrderController.java:19" };
  const ok = check(base(seq({ caption: "주문 접수", text: "createOrder", ...src }))); assert.deepEqual(ok.errors, []); assert.match(ok.traced.join(), /'주문 접수' = createOrder/);
  assert.match(err(seq({ caption: "주문 접수", text: "makeOrder", ...src })), /없는 이름/); assert.match(err(seq({ caption: "주문 접수" })), /'주문 접수': source/); assert.match(err(seq({ caption: "", text: "createOrder", ...src })), /caption 은/);
  const guess = check(base(seq({ caption: "관리자에게 알림", assumed: true }))); assert.deepEqual(guess.errors, []); assert.match(guess.assumed.join(), /관리자에게 알림/);
});
