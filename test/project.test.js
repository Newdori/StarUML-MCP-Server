"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const { open } = require("../src/analyzer/project"), flow = require("../src/analyzer/flow"), model = require("../src/analyzer/model"), { fixture } = require("./helpers");
const ALL = ["shop-java", "shop-express", "shop-kotlin", "api-python", "lib-c", "device-cpp", "desk-csharp"];
const steps = (d, label) => { const p = open(fixture(d)), t = p.trace(p.entries.find(e => e.label === label)); return t.steps.map(s => `${s.fromName}>${s.toName}.${s.method}`); };

test("진입점과 권한", () => {
  const e = open(fixture("shop-java")).entries;
  assert.deepEqual(e.map(x => `${x.kind} ${x.label} ${x.roles}`), ["http POST /orders CUSTOMER", "http DELETE /orders/{id} CUSTOMER", "http GET /orders/all ADMIN", "schedule StockService.reconcile "]);
  assert.deepEqual(open(fixture("shop-express")).entries.map(x => x.label), ["POST /orders", "GET /orders/:id"]);
  assert.equal(open(fixture("api-python")).entries[0].label, "POST /reports/{report_id}/send");
  assert.equal(open(fixture("desk-csharp")).entries[0].kind, "ui");
  assert.equal(open(fixture("lib-c")).entries[0].kind, "api");
});
test("인터페이스를 지나 구현체까지 추적", () => {
  assert.deepEqual(steps("shop-java", "POST /orders"), ["OrderController>OrderServiceImpl.createOrder", "OrderServiceImpl>OrderServiceImpl.validate", "OrderServiceImpl>StockService.decrease", "StockService>StockMapper.updateQuantity", "OrderServiceImpl>PaymentClient.pay", "PaymentClient>RestTemplate.postForObject", "OrderServiceImpl>OrderRepository.save"]);
  assert.ok(steps("shop-express", "POST /orders").includes("PaymentClient>axios.post"));
  assert.ok(steps("desk-csharp", "SaveButton_Click").includes("MainForm>TaskStore.SaveAsync"));
});
test("조건, 반복, 줄 번호가 소스와 일치", () => {
  const p = open(fixture("shop-java")), t = p.trace(p.entries[0]), pay = t.steps.find(s => s.method === "pay"), dec = t.steps.find(s => s.method === "decrease");
  assert.equal(pay.branch, "request.isPrepaid()"); assert.match(dec.loop, /request\.getLines/);
  for (const d of ALL) { const q = open(fixture(d)); for (const e of q.entries) for (const s of q.trace(e).steps) { const [f, n] = s.source.split(/:(?=\d+$)/); assert.ok(fs.readFileSync(path.join(fixture(d), f), "utf8").split("\n")[n - 1].includes(s.method), `${s.source} ${s.method}`); } }
});
test("활동 흐름은 모든 노드가 이어짐", () => {
  for (const d of ALL) { const p = open(fixture(d)); for (const e of p.entries) {
    const g = flow.toGraph(flow.outline(p, e.fn).tree), seen = new Set(["start"]); for (let i = 0; i < g.nodes.length; i++) g.flows.forEach(f => seen.has(f.from) && seen.add(f.to));
    assert.equal(seen.size, g.nodes.length, `${d} ${e.label}`); g.nodes.filter(n => n.kind === "decision").forEach(n => assert.ok(g.flows.filter(f => f.from === n.id && f.guard).length >= 2));
  } }
});
test("양쪽 결과가 같은 분기는 그리지 않음", () => {
  const act = id => ({ t: "act", id, name: id, source: "a:1" }), end = { t: "end", kind: "return", text: "", source: "a:1" }, d = (id, yes, no = []) => ({ t: "if", id, cond: id, source: "a:1", yes, no });
  const kinds = t => flow.toGraph(t).nodes.map(n => n.id).join();
  assert.equal(kinds([act("A1"), d("D1", [end])]), "start,A1,end"); assert.equal(kinds([d("D1", [d("D2", [end], [end])], [act("A1")])]), "start,D1,A1,end");
});
test("클래스 관계", () => {
  const m = model.build(open(fixture("shop-java"))), r = m.relations.map(x => `${m.byId.get(x.from).name} ${x.type} ${m.byId.get(x.to).name}${x.multiplicity || ""}`);
  for (const w of ["OrderServiceImpl realization OrderService", "OrderController association OrderService", "Order association OrderLine*"]) assert.ok(r.includes(w), w);
  assert.ok(!r.includes("OrderController dependency OrderServiceImpl"));
  const c = model.build(open(fixture("desk-csharp"))); assert.ok(c.relations.some(x => x.type === "composition" && c.byId.get(x.to).name === "Notifier"));
});
test("없는 폴더와 상대경로는 거부", () => { assert.throws(() => open("C:\\없는폴더\\x")); assert.throws(() => open("test")); });
test("Kotlin: 식 본문 함수, when, 본문 없는 data class", () => {
  const p = open(fixture("shop-kotlin")), t = p.trace(p.entries[0]);
  assert.deepEqual(p.entries.map(e => `${e.label} ${e.fn.name}`), ["POST /orders create", "GET /orders/{id} find", "OrderService.cleanUp cleanUp"]);
  assert.deepEqual(t.steps.map(s => [s.method, s.branch, s.loop].filter(Boolean).join("|")), ["create", "reserve|l in req.lines", 'charge|req.kind = "CARD"', "hold|req.kind = 그 외", "save"]);
  assert.deepEqual(p.trace(p.entries[2]).steps.map(s => [s.method, s.branch, s.loop].filter(Boolean).join("|")), ["findOld", "delete|repo.findOld() 각각", "isFull", "compact|repo.isFull()", "settle"]);
  const m = model.build(p), a = n => m.items.find(i => i.name === n).attributes.map(x => `${x.name}:${x.type}`).join();
  assert.equal(a("OrderService"), "repo:OrderRepository,pay:PaymentClient"); assert.equal(a("OrderRequest"), "lines:List<String>,total:Int,kind:String");
});
test("C++: 머리글(.h)의 클래스, 순수 가상 함수, Qt 슬롯, break", () => {
  const p = open(fixture("device-cpp")), m = model.build(p), start = p.entries.find(e => e.label === "Panel.onStart");
  assert.deepEqual(p.entries.map(e => `${e.kind} ${e.label}`), ["main device main", "ui Panel.onStart", "ui Panel.on_stopButton_clicked"]);
  assert.deepEqual(p.trace(p.entries[0]).steps.slice(0, 2).map(s => `${s.toName}.${s.method}`), ["Device.start", "SerialPort.open"]);
  assert.equal(m.items.find(i => i.name === "Port").kind, "interface"); assert.ok(m.items.some(i => i.name === "Config"));
  assert.deepEqual(m.items.find(i => i.name === "Panel").operations.map(o => `${o.visibility} ${o.name} ${o.returns}`), ["private onStart ", "private on_stopButton_clicked "]);
  assert.ok(m.relations.some(r => r.type === "realization" && m.byId.get(r.to).name === "Port"));
  const g = flow.toGraph(flow.outline(p, start.fn, 8).tree), id = n => g.nodes.find(x => x.name.includes(n)).id, to = (a, guard) => g.flows.find(f => f.from === id(a) && f.guard === guard).to;
  assert.equal(to("device_->start()", "예"), id("Device.mode"), "break 는 반복 밖으로"); assert.equal(to("반복: n < retry_", "반복"), id("Device.start"), "do-while 은 본문 처음으로");
});
test("record 의 구성 요소", () => {
  const { parseFile } = require("../src/analyzer/parse"), attrs = (src, file) => { const f = parseFile(src, file); return model.build({ files: new Map([[file, f]]), classes: new Map(), callsOf: () => [] }).items[0].attributes.map(a => `${a.name}:${a.type}`).join(); };
  assert.equal(attrs("public record Order(@NotNull Long id, List<Line> lines) { }", "Order.java"), "id:Long,lines:List<Line>");
  assert.equal(attrs("namespace A; public record Order(int Id, string? Memo = null);", "Order.cs"), "Id:int,Memo:string?");
});
test("Java 람다 안의 호출도 대상 객체를 바로 찾음", () => {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "lambda-"));
  try {
    fs.writeFileSync(path.join(dir, "A.java"), "class A { private final B b; void run(java.util.List<String> xs) { xs.forEach(x -> b.save(x)); if (xs.isEmpty()) b.skip(); else b.done(); } }\nclass B { void save(String s) { } void skip() { } void done() { } }");
    const p = open(dir), t = p.trace(p.entries[0]);
    assert.deepEqual(t.steps.map(s => [s.toName, s.method, s.branch, s.loop].join("|")), ["B|save||xs 각각", "B|skip|xs.isEmpty()|", "B|done|not (xs.isEmpty())|"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("C++: MFC 메시지 맵과 구형 Qt SLOT 을 화면 이벤트로 인식", () => {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "mfc-"));
  try {
    fs.writeFileSync(path.join(dir, "Dlg.cpp"), "class CLink { public: void Close(); };\nclass CDlg : public CDialogEx { CDlg(); void OnGo(); void OnTimeout(); DECLARE_MESSAGE_MAP()\nprivate: CLink m_link; };\nBEGIN_MESSAGE_MAP(CDlg, CDialogEx)\n  ON_BN_CLICKED(IDC_GO, &CDlg::OnGo)\nEND_MESSAGE_MAP()\nCDlg::CDlg() : CDialogEx(1) { connect(t, SIGNAL(timeout()), this, SLOT(OnTimeout())); }\nvoid CDlg::OnGo() { m_link.Close(); }\nvoid CDlg::OnTimeout() { m_link.Close(); }\nvoid CLink::Close() { }");
    const p = open(dir); assert.deepEqual(p.entries.map(e => `${e.kind} ${e.label}`), ["ui CDlg.OnGo", "ui CDlg.OnTimeout"]);
    assert.deepEqual(p.trace(p.entries[1]).steps.map(s => `${s.toName}.${s.method}`), ["CLink.Close"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("C: 파일이 하나뿐인 라이브러리는 공개 함수가 진입점", () => {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "onelib-"));
  try {
    fs.writeFileSync(path.join(dir, "sync.h"), "int Update(int a);\nint Create(void);\nint CreateWith(int p);\nint Version(void);\n");
    fs.writeFileSync(path.join(dir, "sync.c"), "#include \"sync.h\"\nstatic int Check(int a)\n{\n    return a > 0;\n}\nstatic int OnTick(void *p)\n{\n    return Check(1);\n}\nint CreateWith(int p)\n{\n    return Check(p);\n}\nint Create(void)\n{\n    return CreateWith(1);\n}\nint Update(int a)\n{\n    if (Check(a)) {\n        return Check(a + 1);\n    }\n    return 0;\n}\nint Version(void)\n{\n    return 3;\n}\n");
    const p = open(dir); assert.deepEqual(p.entries.map(e => `${e.kind} ${e.label}`), ["api Update", "api Create", "api Version"]); assert.deepEqual(p.trace(p.entries[1]).steps.map(s => s.method), ["CreateWith", "Check"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
