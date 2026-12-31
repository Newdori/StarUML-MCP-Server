"use strict";
// 실제 StarUML 5.0.2 로 하는 종단 시험: MCP 클라이언트 → 초안 → 이름 다듬기 → 검사 → StarUML → PNG.
// 열려 있는 프로젝트에 'E2E 시험' 모델을 추가합니다. 저장하지는 않습니다.
// 사용법: node test/e2e-staruml.js [결과 폴더]
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("node:assert"), { fixture, client, specOf } = require("./helpers");
(async () => {
  const out = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-e2e-")), c = client();
  try {
    await c.send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
    const s = specOf((await c.tool("diagram_draft", { project_root: fixture("shop-java"), types: ["usecase", "sequence", "activity", "class"], detail: "both", entries: ["POST /orders"], model: "E2E 시험" })).text);
    for (const m of s.diagrams.find(g => g.type === "sequence").messages) { if (m.branch) m.branch = "선결제 주문"; if (m.loop) m.loop = "주문 항목마다"; }
    const r = await c.tool("staruml_draw", { ...s, output_dir: out });
    console.log(r.text); assert.equal(r.isError, false); assert.doesNotMatch(r.text, /\[실패\]|\[안내\] 라벨/);
    const png = fs.readdirSync(out).filter(f => f.endsWith(".png")); assert.equal(png.length, 5, png.join()); png.forEach(f => assert.ok(fs.statSync(path.join(out, f)).size > 1000, f));
    assert.match((await c.tool("staruml_validate", JSON.parse(fs.readFileSync(path.join(out, fs.readdirSync(out).find(f => f.endsWith(".json"))), "utf8")))).text, /통과/); // 저장한 정의를 그대로 다시 쓸 수 있어야 함
    assert.match((await c.tool("staruml_status")).text, /실행 중/);
    console.log(`\n종단 시험 통과: ${out}`);
  } finally { await c.close(); }
})().catch(e => { console.error("종단 시험 실패:", e.message); process.exitCode = 1; });
