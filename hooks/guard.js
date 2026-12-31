"use strict";
// AI 가 StarUML 파일(.uml)을 직접 쓰면 그림과 모델의 연결이 빠져 도형에 M 표시가 붙고 편집할 때 StarUML 오류가 납니다.
// 그런 쓰기만 막습니다. 같은 확장자를 쓰는 PlantUML 문서(@startuml)는 막지 않습니다.
const REASON = "StarUML 파일(.uml)은 직접 쓰거나 고칠 수 없습니다. 도형에 M 표시가 붙고 편집할 때 StarUML 오류가 납니다. staruml5 도구의 diagram_draft 로 초안을 만들고 staruml_draw 로 그리세요. 파일이 필요하면 staruml_draw 의 save_as 에 경로를 넣으세요. 도구가 보이지 않으면 파일을 만들지 말고 사용자에게 알리세요.";
function blocked(call) {
  const i = call && call.tool_input || {}, body = [i.content, i.new_string, ...(Array.isArray(i.edits) ? i.edits.map(e => e && e.new_string) : [])].filter(Boolean).join("\n");
  return /\.uml$/i.test(String(i.file_path || "").trim()) && !/^\s*@start/m.test(body);
}
if (require.main === module) {
  let text = ""; process.stdin.setEncoding("utf8");
  process.stdin.on("data", c => { text += c; }).on("end", () => {
    let call = null; try { call = JSON.parse(text); } catch { /* 읽지 못하면 막지 않음 */ }
    if (blocked(call)) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: REASON } }));
  });
}
module.exports = { blocked };
