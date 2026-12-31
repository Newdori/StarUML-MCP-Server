"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path"), { fixture, client, specOf } = require("./helpers"), { TOOLS, CALL } = require("../src/server");
const ROOT = path.join(__dirname, "..");

test("MCP 규약: 초기화, 도구 목록, 오류", async () => {
  const c = client(), i = (await c.send("initialize", { protocolVersion: "2025-03-26" })).result; assert.equal(i.protocolVersion, "2025-03-26"); assert.match(i.instructions, /diagram_draft/);
  assert.equal((await c.send("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-06-18"); c.notify("notifications/initialized"); c.notify("notifications/cancelled");
  const t = (await c.send("tools/list")).result.tools; assert.deepEqual(t.map(x => x.name), ["project_scan", "project_trace", "project_classes", "diagram_draft", "staruml_validate", "staruml_draw", "staruml_export", "staruml_status"]); t.forEach(x => assert.equal(x.inputSchema.type, "object")); assert.deepEqual(Object.keys(TOOLS).sort(), Object.keys(CALL).sort());
  assert.equal((await c.send("nope")).error.code, -32601); assert.equal((await c.tool("constructor")).error.code, -32602); assert.equal((await c.tool("project_scan", { project_root: "x" })).isError, true); assert.equal(await c.close(), 0);
});
test("분석 도구", async () => {
  const c = client(), root = fixture("shop-java"); assert.match((await c.tool("project_scan", { project_root: root })).text, /E1 \[http\] POST \/orders/); assert.match((await c.tool("project_trace", { project_root: root, entry: "E1", code: true })).text, /PaymentClient\.pay.*\n[^]*26: /); assert.match((await c.tool("project_classes", { project_root: root, filter: "Service" })).text, /realization→ OrderService/);
  assert.match((await c.tool("staruml_validate", { project_root: root, model: "m", diagrams: JSON.stringify([{ type: "sequence", name: "s", participants: [{ id: "a", name: "A" }], messages: [{ from: "a", to: "a", type: "call", text: "zzz", source: "x.java:1" }] }]) })).text, /파일이 없습니다/); await c.close();
});
test("초안을 받아 이름을 다듬고, 지어낸 이름은 걸러짐", async () => {
  const c = client(), r = await c.tool("diagram_draft", { project_root: fixture("shop-java"), types: ["sequence", "activity"], entries: ["E1"] }), s = specOf(r.text); assert.match(r.text, /아직 그리지 않았습니다/); assert.match(r.text, /staruml_draw/);
  const pay = s.diagrams[0].messages.find(m => m.text === "pay"); pay.branch = "선결제 주문"; s.diagrams[1].nodes.find(n => n.kind === "decision").name = "주문 항목이 비었는가?"; assert.match((await c.tool("staruml_validate", s)).text, /통과/);
  pay.text = "payAll"; const bad = await c.tool("staruml_draw", s); assert.equal(bad.isError, true); assert.match(bad.text, /그리지 않았습니다[^]*'payAll'/); await c.close();
});
test("네트워크에 접속하지 않고 설정도 받지 않음", () => {
  const files = fs.readdirSync(path.join(ROOT, "src"), { recursive: true }).filter(f => f.endsWith(".js")); assert.ok(files.length > 8);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "src", f), "utf8"), /require\("(node:)?(http|https|http2|net|tls|dgram|dns)"\)|\bfetch\(|WebSocket/, f);
  const plugin = require("../.claude-plugin/plugin.json"), market = require("../.claude-plugin/marketplace.json"), server = plugin.mcpServers.staruml5;
  assert.ok(!plugin.userConfig && !server.env, "설정을 요구하면 사내 앱에서 서버가 빠질 수 있음"); assert.ok(fs.existsSync(server.args[0].replace("${CLAUDE_PLUGIN_ROOT}", ROOT)));
  assert.equal(plugin.version, require("../package.json").version, "배포할 때 두 파일의 version 을 함께 올릴 것"); assert.equal(market.plugins[0].name, plugin.name);
});
