"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path"), os = require("os"), { fixture, client } = require("./helpers"), { TOOLS, CALL } = require("../src/server"), { draft } = require("../src/draft");
const ROOT = path.join(__dirname, "..");

test("MCP 규약: 초기화, 도구 목록, 오류", async t => {
  const c = client(t), i = (await c.send("initialize", { protocolVersion: "2025-03-26" })).result; assert.equal(i.protocolVersion, "2025-03-26"); assert.match(i.instructions, /diagram_draft/);
  assert.equal((await c.send("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-06-18"); c.notify("notifications/initialized"); c.notify("notifications/cancelled");
  const tools = (await c.send("tools/list")).result.tools; assert.deepEqual(tools.map(x => x.name), ["project_scan", "project_trace", "project_classes", "diagram_draft", "staruml_draw", "staruml_draw_custom", "staruml_export", "staruml_status"]); tools.forEach(x => assert.equal(x.inputSchema.type, "object")); assert.deepEqual(Object.keys(TOOLS).sort(), Object.keys(CALL).sort());
  assert.equal((await c.send("nope")).error.code, -32601); assert.equal((await c.tool("constructor")).error.code, -32602); assert.equal((await c.tool("project_scan", { project_root: "x" })).isError, true); assert.equal(await c.close(), 0);
});
test("분석 도구", async t => {
  const c = client(t), root = fixture("shop-java"); assert.match((await c.tool("project_scan", { project_root: root })).text, /E1 \[http\] POST \/orders/); assert.match((await c.tool("project_trace", { project_root: root, entry: "E1", code: true })).text, /PaymentClient\.pay.*\n[^]*26: /); assert.match((await c.tool("project_classes", { project_root: root, filter: "Service" })).text, /realization→ OrderService/);
  assert.match((await c.tool("staruml_draw_custom", { project_root: root, model: "m", diagrams: JSON.stringify([{ type: "sequence", name: "s", participants: [{ id: "a", name: "A" }], messages: [{ from: "a", to: "a", type: "call", text: "zzz", source: "x.java:1" }] }]) })).text, /파일이 없습니다/); await c.close();
});
test("초안은 번호와 이름만 보여 주고, 정의(JSON)는 보내지 않음", async t => {
  const c = client(t), r = await c.tool("diagram_draft", { project_root: fixture("shop-java"), types: "sequence, activity", entries: "E1" }); // 배열 대신 문자열을 보내는 모델 대응
  assert.match(r.text, /초안 D1 .*아직 그리지 않았습니다/); assert.match(r.text, /1\.f\d+ 조건\(opt\) m\d+~m\d+: .*isPrepaid/); assert.match(r.text, /draft_id="D1"/); assert.doesNotMatch(r.text, /"participants"|"source"/); assert.ok(r.text.length < 4000, `${r.text.length}자`);
  assert.match((await c.tool("staruml_draw", { draft_id: "D9" })).text, /초안 D9 이 없습니다/);
  const lane = await c.tool("staruml_draw", { draft_id: "D1", lanes: [{ name: "서버", items: ["2.A1"] }] }); assert.equal(lane.isError, true); assert.match(lane.text, /아직 그리지 않았습니다[^]*2\.A2 /); assert.doesNotMatch(lane.text, /2\.A1 /); await c.close();
});
test("지어낸 이름은 그리기 전에 걸러짐", async t => {
  const s = draft({ project_root: fixture("shop-java"), types: ["sequence"], entries: ["E1"] }).spec; s.diagrams[0].messages.find(m => m.text === "pay").text = "payAll";
  const c = client(t), bad = await c.tool("staruml_draw_custom", s); assert.equal(bad.isError, true); assert.match(bad.text, /그리지 않았습니다[^]*'payAll'/); await c.close();
});
test("저장해 둔 정의로 다시 그리기: 없는 파일, 깨진 파일, 소스와 다른 정의는 그리지 않음", async t => {
  const c = client(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-test-")), f = path.join(dir, "정의.json"), call = definition => c.tool("staruml_draw", { definition });
  assert.match((await call(path.join(dir, "없음.json"))).text, /definition 파일이 없습니다/);
  fs.writeFileSync(f, "{"); assert.match((await call(f)).text, /읽지 못했습니다/);
  const s = draft({ project_root: fixture("shop-java"), types: ["sequence"], entries: ["E1"] }).spec; s.diagrams[0].messages.find(m => m.text === "pay").text = "payAll"; fs.writeFileSync(f, JSON.stringify(s)); assert.match((await call(f)).text, /그리지 않았습니다[^]*'payAll'/);
  fs.rmSync(dir, { recursive: true }); await c.close();
});
test(".uml 직접 쓰기만 막음", () => {
  const { spawnSync } = require("child_process"), hook = require("../hooks/hooks.json").hooks.PreToolUse[0], file = /\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)/.exec(hook.hooks[0].command)[1];
  const run = input => spawnSync(process.execPath, [path.join(ROOT, file)], { input: typeof input === "string" ? input : JSON.stringify({ tool_name: "Write", tool_input: input }), encoding: "utf8" }), denied = i => { const r = run(i); assert.equal(r.status, 0); return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision === "deny" : false; };
  assert.ok(["Write", "Edit"].every(t => new RegExp(`^(${hook.matcher})$`).test(t)));
  assert.equal(denied({ file_path: "C:\\work\\주문.uml", content: "<?xml version=\"1.0\"?><XPD:PROJECT>" }), true); assert.equal(denied({ file_path: "C:\\work\\A.UML", old_string: "a", new_string: "b" }), true);
  assert.equal(denied({ file_path: "docs/a.uml", content: "@startuml\nA -> B\n@enduml" }), false); assert.equal(denied({ file_path: "docs/a.md", content: "a.uml" }), false); assert.equal(denied("깨진 입력"), false);
});
test("네트워크에 접속하지 않고 설정도 받지 않음", () => {
  const files = fs.readdirSync(path.join(ROOT, "src"), { recursive: true }).filter(f => f.endsWith(".js")); assert.ok(files.length > 8);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "src", f), "utf8"), /require\("(node:)?(http|https|http2|net|tls|dgram|dns)"\)|\bfetch\(|WebSocket/, f);
  const plugin = require("../.claude-plugin/plugin.json"), market = require("../.claude-plugin/marketplace.json"), server = plugin.mcpServers.staruml5;
  assert.ok(!plugin.userConfig && !server.env, "설정을 요구하면 사내 앱에서 서버가 빠질 수 있음"); assert.ok(fs.existsSync(server.args[0].replace("${CLAUDE_PLUGIN_ROOT}", ROOT)));
  assert.equal(plugin.version, require("../package.json").version, "배포할 때 두 파일의 version 을 함께 올릴 것"); assert.equal(market.plugins[0].name, plugin.name);
});
test("project_trace 는 갈래를 상자로 묶어 보여 준다", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-test-"));
  fs.writeFileSync(path.join(dir, "A.java"), "class P { void card() {} void bank() {} void etc() {} }\nclass A { private P p; public static void main(String[] a) { new A().run(1); }\n void run(int t) { if (t == 1) { p.card(); } else if (t == 2) { p.bank(); } else { p.etc(); } for (int i = 0; i < t; i++) { p.card(); } } }");
  const text = (await CALL.project_trace({ project_root: dir, entry: "main" })).text; fs.rmSync(dir, { recursive: true });
  assert.match(text, /┌ alt \[t == 1\]\n│ .*card[^\n]*\n├ \[t == 2\]\n│ .*bank[^\n]*\n├ \[그 외\]\n│ .*etc[^\n]*\n┌ loop \[int i = 0; i < t; i\+\+\]\n│ .*card/); assert.doesNotMatch(text, /\*\[|not \(/);
});
test("스킬: seq-diagram 은 부를 때만 쓰이고, 문서의 예시는 검사를 통과한다", () => {
  const { check } = require("../src/validate"), read = n => fs.readFileSync(path.join(ROOT, "skills", n, "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), head = s => /^---\n([^]*?)\n---\n/.exec(s)[1];
  const seq = read("seq-diagram"), base = read("staruml-diagram"); assert.match(head(seq), /^name: seq-diagram$/m); assert.match(head(seq), /^disable-model-invocation: true$/m); assert.doesNotMatch(head(base), /disable-model-invocation/);
  const [plan, spec] = [...seq.matchAll(/```json\n([^]*?)\n```/g)].map(m => JSON.parse(m[1])), made = draft({ ...plan, project_root: fixture("shop-java") }), r = check({ ...spec, project_root: fixture("shop-java") }); assert.deepEqual(r.errors, []); assert.deepEqual(r.warnings, []); assert.equal(r.assumed.length, 1); assert.equal(r.traced.length, 3);
  assert.equal(made.spec.diagrams.length, 1); assert.deepEqual(made.spec.diagrams[0].participants.slice(1, 4).map(p => p.name), plan.blocks.map(b => b.name)); assert.doesNotMatch(made.notes.join(), /찾지 못한/); assert.match(seq, /무조건 시퀀스 다이어그램 한 장/);
  assert.equal(JSON.parse(`{${/```json\n("frames"[^]*?)\n```/.exec(base)[1]}}`).frames[0].operands.length, 3);
  assert.equal(require("../package.json").version, require("../.claude-plugin/plugin.json").version);
});
