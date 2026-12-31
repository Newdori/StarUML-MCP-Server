#!/usr/bin/env node
"use strict";
// MCP 클라이언트 없이 명령줄에서 쓰는 도구. 서버와 같은 기능을 부릅니다.
const fs = require("fs"), path = require("path"), { CALL } = require("./server"), { draft, summary } = require("./draft");

const HELP = `사용법:
  node src/cli.js status                        StarUML 연결 확인
  node src/cli.js scan <프로젝트>                진입점 목록
  node src/cli.js trace <프로젝트> <E1>          호출 순서와 분기 흐름
  node src/cli.js draft <프로젝트> [옵션]         이름을 다듬지 않은 초안을 그리기
  node src/cli.js draw <정의.json>               저장해 둔 정의 다시 그리기

draft 옵션:
  --types usecase,sequence,collaboration,activity,class   --detail overview|full|both
  --entries "E1,POST /orders"   --classes "Order,OrderService"   --max 3
  --model 이름   --out 폴더   --save 파일.uml   --new-project
  --no-draw   그리지 않고 정의(JSON)만 출력`;

async function main(argv) {
  const opt = {}, pos = [];
  for (let i = 0; i < argv.length; i++) { const m = /^--(.+)$/.exec(argv[i]); if (!m) pos.push(argv[i]); else opt[m[1]] = ["new-project", "no-draw", "help"].includes(m[1]) ? true : argv[++i]; }
  const [cmd, target, extra] = pos, abs = p => (p === undefined ? undefined : path.resolve(p)), split = v => (v ? String(v).split(",").map(s => s.trim()).filter(Boolean) : undefined);
  const show = r => { console.log(r.text); return r.ok && r.saved !== false ? 0 : 1; };
  if (!cmd || opt.help) { console.log(HELP); return cmd || opt.help ? 0 : 1; }
  if (cmd === "status") return show(await CALL.staruml_status({}));
  if (cmd === "scan" && target) return show(await CALL.project_scan({ project_root: abs(target), filter: extra }));
  if (cmd === "trace" && target && extra) return show(await CALL.project_trace({ project_root: abs(target), entry: extra }));
  if (cmd === "draw" && target) {
    const spec = JSON.parse(fs.readFileSync(abs(target), "utf8"));
    if (spec.project_root) spec.project_root = path.resolve(path.dirname(abs(target)), spec.project_root); // 상대경로는 정의 파일 기준
    return show(await CALL.staruml_draw_custom({ ...spec, output_dir: abs(opt.out), save_as: abs(opt.save), new_project: opt["new-project"] }, { saved: true }));
  }
  if (cmd === "draft" && target) {
    const a = { project_root: abs(target), types: split(opt.types) || ["usecase", "sequence"], detail: opt.detail, entries: split(opt.entries), classes: split(opt.classes), max_diagrams: opt.max, model: opt.model, output_dir: abs(opt.out), save_as: abs(opt.save), new_project: opt["new-project"] };
    const r = draft(a); console.error(summary(r) + "\n");
    if (!opt["no-draw"]) return show(await CALL.staruml_draw_custom({ ...r.spec, output_dir: a.output_dir, save_as: a.save_as, new_project: a.new_project }));
    console.log(JSON.stringify(r.spec, null, 2)); return 0;
  }
  console.log(HELP); return 1;
}
main(process.argv.slice(2)).then(c => { process.exitCode = c; }, e => { console.error(`오류: ${e.message}`); process.exitCode = 1; });
