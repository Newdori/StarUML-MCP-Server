"use strict";
const path = require("path"), readline = require("readline"), { spawn } = require("child_process");
const fixture = n => path.join(__dirname, "fixtures", n);

// 서버를 실제 MCP 클라이언트처럼 표준 입출력으로 부릅니다.
function client() {
  const p = spawn(process.execPath, [path.join(__dirname, "../src/server.js")], { stdio: ["pipe", "pipe", "inherit"] }), wait = new Map(); let id = 0;
  readline.createInterface({ input: p.stdout }).on("line", l => { const m = JSON.parse(l); if (wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } });
  const send = (method, params) => new Promise(r => { wait.set(++id, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  return {
    send, notify: method => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n"),
    tool: async (name, args = {}) => { const r = await send("tools/call", { name, arguments: args }); return r.result ? { text: r.result.content[0].text, isError: r.result.isError } : r; },
    close: () => new Promise(r => { p.on("exit", r); p.stdin.end(); })
  };
}
// diagram_draft 의 답에서 정의를 꺼냅니다.
const specOf = text => JSON.parse(text.slice(text.indexOf("\n초안:\n") + 5));
module.exports = { fixture, client, specOf };
