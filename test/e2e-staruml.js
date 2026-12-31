"use strict";
// 실제 StarUML 5.0.2 로 하는 종단 시험: MCP 클라이언트 → 초안 → 이름 다듬기 → StarUML → PNG.
// 열려 있는 프로젝트에 'E2E 시험' 모델을 추가합니다. 저장하지는 않습니다.
// StarUML 이 꺼져 있을 때는 .uml 저장과, 보안 프로그램이 저장을 막는 상황도 시험합니다.
// 사용법: node test/e2e-staruml.js [결과 폴더]
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("node:assert"), { execFileSync } = require("child_process"), { fixture, client } = require("./helpers");
const ROOT = fixture("shop-java");

// 저장된 .uml 의 도형이 모두 모델과 이어져 있어야 합니다. 빠지면 M 표시가 붙습니다. 글자, 메모, 시스템 경계는 원래 모델이 없습니다.
function linked(file, ...types) {
  const s = fs.readFileSync(file, "utf8"), ids = new Set([...s.matchAll(/guid="([^"]+)"/g)].map(m => m[1])), stack = []; let n = 0;
  for (const m of s.matchAll(/<XPD:OBJ name="([^"]*)" type="([^"]*)"|<\/XPD:OBJ>|<XPD:REF name="Model">([^<]*)<|<XPD:ATTR name="FillColor"/g)) {
    if (m[2]) stack.push({ name: m[1], type: m[2] });
    else if (m[3] !== undefined) { assert.ok(ids.has(m[3]), `끊긴 참조: ${stack.at(-1).type}`); stack.at(-1).model = true; }
    else if (m[0] !== "</XPD:OBJ>") stack.at(-1).fill = true;
    else { const o = stack.pop(); if (/^(Owned|Contained)Views\[/.test(o.name) && !/^UML(Text|Note|NoteLink|SystemBoundary)View$/.test(o.type)) { n++; assert.ok(o.model && o.fill, `모델이나 색이 없는 도형: ${o.type}`); } }
  }
  assert.ok(n > 3); for (const t of types) assert.ok(s.includes(`type="UML${t}View"`), `${t} 도형이 없음`);
}
const ITEMS = ["SystemBoundary", "UseCase", "Package", "Actor", "Association", "Include", "Extend", "Generalization", "Dependency", "Note", "NoteLink", "Swimlane", "ActionState", "SubactivityState", "ObjectFlowState", "SignalAcceptState", "SignalSendState", "FlowFinalState", "FinalState", "Pseudostate", "Transition",
  "Class", "Interface", "Enumeration", "Signal", "Exception", "Subsystem", "Port", "Part", "Connector", "ColObject", "Link", "AssociationClass", "Frame", "CombinedFragment", "InteractionOperand", "SeqObject", "SeqStimulus",
  "Component", "ComponentInstance", "Artifact", "Node", "NodeInstance", "Realization", "State", "SubmachineState", "ColStimulus"];
async function saving(c, out) {
  const draw = async (types, a) => { const id = /초안 (D\d+)/.exec((await c.tool("diagram_draft", { project_root: ROOT, types, entries: ["POST /orders"], model: "저장 시험" })).text)[1]; return c.tool("staruml_draw", { draft_id: id, ...a }); };
  const all = path.join(out, "전체 항목.uml"), e = await c.tool("staruml_draw_custom", { ...require("./all-items"), save_as: all, output_dir: path.join(out, "전체 항목") }); console.log(e.text); assert.equal(e.isError, false); assert.doesNotMatch(e.text, /\[실패\]|비슷한 도형/); linked(all, ...ITEMS);
  const ok = path.join(out, "저장.uml"), r = await draw(["usecase", "sequence", "class"], { save_as: ok }); assert.equal(r.isError, false, r.text); assert.match(r.text, /\[저장\]/); assert.doesNotMatch(r.text, /비슷한 도형/); linked(ok, "SystemBoundary", "CombinedFragment");

  const deny = path.join(out, "막힌 폴더"), blocked = path.join(deny, "막힘.uml"), me = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`, acl = (...a) => execFileSync("icacls", [deny, ...a], { stdio: "ignore" }); fs.mkdirSync(deny);
  acl("/deny", `${me}:(WD,AD)`);
  let b; try { b = await draw(["sequence"], { save_as: blocked, output_dir: out }); } finally { acl("/remove:d", me); }
  console.log(b.text); assert.match(b.text, /저장하지 못했습니다[^]*닫지 마세요[^]*예외로 등록/); assert.ok(!fs.existsSync(blocked)); assert.match((await c.tool("staruml_status")).text, /저장하지 않은 내용 있음/);

  // 저장되지 않은 그림이 있는 프로젝트를 닫으면 안 되고, 남겨 둔 정의로 다시 그릴 수 있어야 합니다.
  const def = /\[정의\] (.+)/.exec(b.text)[1].trim(), no = await c.tool("staruml_draw", { definition: def, new_project: true }); assert.equal(no.isError, true); assert.match(no.text, /저장하지 않은 변경/);
  const again = await c.tool("staruml_draw", { definition: def, save_as: path.join(out, "추가.uml") }); assert.equal(again.isError, false, again.text); assert.match(again.text, /모델: 저장 시험 \(2\)[^]*이미 열려 있던 프로젝트에 추가/);
}
(async () => {
  const out = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-e2e-")), c = client();
  try {
    await c.send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
    if (/실행 중이 아님/.test((await c.tool("staruml_status")).text)) await saving(c, out); else console.log("StarUML 이 켜져 있어 저장 시험은 건너뜁니다.");
    const d = (await c.tool("diagram_draft", { project_root: ROOT, types: ["usecase", "sequence", "activity", "class", "collaboration"], detail: "both", entries: ["POST /orders"], model: "E2E 시험" })).text, id = /초안 (D\d+)/.exec(d)[1];
    const labels = Object.fromEntries([...d.matchAll(/^ {2}(\d+\.f\d+) (조건|반복)\(/gm)].map(m => [m[1], m[2] === "조건" ? "선결제 주문" : "주문 항목마다"])), png = path.join(out, "그림"), r = await c.tool("staruml_draw", { draft_id: id, labels, notes: [{ target: "2.m4", text: "재고가 모자라면 예외" }], lanes: [{ name: "주문 서버", items: ["3.D1", "3.A1", "3.A2", "3.A4"] }, { name: "결제사", items: ["3.A3"] }], output_dir: png });
    console.log(r.text); assert.equal(r.isError, false); assert.equal(Object.keys(labels).length, 2); assert.doesNotMatch(r.text, /\[실패\]|\[안내\] 라벨|비슷한 도형|반영하지 않은/);
    const files = fs.readdirSync(png).filter(f => f.endsWith(".png")); assert.equal(files.length, 6, files.join()); files.forEach(f => assert.ok(fs.statSync(path.join(png, f)).size > 1000, f));
    assert.match((await c.tool("staruml_draw", { draft_id: id })).text, /이미 StarUML 에 그렸습니다/);
    console.log(`\n종단 시험 통과: ${out}`);
  } finally { await c.close(); }
})().catch(e => { console.error("종단 시험 실패:", e.message); process.exitCode = 1; });
