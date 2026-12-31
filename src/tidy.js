"use strict";
// 오류 검사만 하는 상자를 정리합니다. 성공했는지 확인하고 이어 가는 조건을 모두 상자로 그리면 C 소스는 겹친 opt 로 가득 차 흐름이 보이지 않습니다.
// 이름을 짐작하지 않고 코드의 모양으로 고릅니다.
//  1. "성공이면 계속": X_OK == eError 처럼 성공 값과 같은지만 보는 조건. 다른 조건과 && 로 묶였으면 그 부분만 뺍니다.
//  2. 오류만 적고 끝나는 if 의 else: if (NULL == p) { eError = X_ERR_ARGUMENT; } else { 본문 }
const GOOD = /^(?:[A-Za-z_]\w*(?:::|\.))*(?:[A-Z][A-Z0-9]*_)*(?:OK|SUCCESS|NO_?ERROR)$/, FAULT = /(?:^|_)(?:ERR|ERROR|FAIL|FAILED|FAILURE|INVALID|BAD)(?:_|$)/;

function closes(s) { // 첫 괄호가 끝에서 닫히는지
  let d = 0; for (let i = 0; i < s.length; i++) { if (s[i] === "(") d++; if (s[i] === ")" && --d === 0) return i === s.length - 1; } return false;
}
function bare(s) { s = s.trim(); while (s[0] === "(" && closes(s)) s = s.slice(1, -1).trim(); return s; }
function terms(s) { // && 로 나눕니다. 같은 깊이에 || 가 있으면 나누지 않습니다.
  s = bare(s); const out = []; let d = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if ("([{".includes(s[i])) d++; else if (")]}".includes(s[i])) d--; else if (d) continue;
    else if (s.startsWith("||", i) || /^\sor\s/.test(s.slice(i, i + 4))) return [s];
    else if (s.startsWith("&&", i)) { out.push(s.slice(from, i)); from = i + 2; i++; } else if (/^\sand\s/.test(s.slice(i, i + 5))) { out.push(s.slice(from, i)); from = i + 5; i += 4; }
  }
  return [...out, s.slice(from)].map(bare);
}
const mixed = s => /&&|\|\||\s(?:and|or)\s/.test(s); // 조건 여럿이 든 글
// 여럿을 && 로 잇습니다(파이썬은 and). 안에 || 가 있으면 괄호로 묶습니다.
const both = (L, py) => (L.length > 1 ? L.map(s => (/\|\||\sor\s/.test(s) && !(s[0] === "(" && closes(s)) && !/^not \(/.test(s) ? `(${s})` : s)) : L).join(py ? " and " : " && ");
const against = (s, op) => { const m = new RegExp(`^((?:->|[^=!<>&|])+?)\\s*${op}\\s*((?:->|[^=!<>&|])+)$`).exec(s); return !!m && !mixed(s) && GOOD.test(m[1]) !== GOOD.test(m[2]); };
const success = s => { const not = /^not \((.*)\)$/.exec(s); return not ? against(bare(not[1]), "!==?") || /^FAILED\s*\(.*\)$/.test(not[1]) : against(s, "===?") || /^SUCCEEDED\s*\(.*\)$/.test(s); };
// 성공 확인을 뺀 나머지. 뺄 것이 없으면 undefined, 모두 성공 확인이면 ""
function plain(text) { const all = terms(text), rest = all.filter(t => !success(t)); return rest.length === all.length ? undefined : both(rest, /\sand\s/.test(text) && !text.includes("&&")); }
// 오류 값을 적거나 바로 끝내기만 하는 갈래인지. code: 주석과 문자열을 지운 본문
function faulty(code) {
  if ((code.match(/;/g) || []).length > 4 || /\b(?:for|while|switch|if)\s*\(/.test(code)) return false;
  return /\bthrow\b/.test(code) || /\breturn\s+(?:-\s*\d+|NULL|nullptr|null|false|FALSE)\s*;/.test(code) || [...code.matchAll(/(?:[^=!<>]=|\breturn)\s*([A-Za-z_][\w:.]*)\s*;/g)].some(m => { const v = m[1].split(/::|\./).pop(); return FAULT.test(v) && !GOOD.test(v); });
}
// 조건의 반대
function flip(s) {
  s = bare(s); if (mixed(s)) return `not (${s})`;
  const m = /^((?:->|[^=!<>&|])+?)\s*(==|!=)(=?)\s*((?:->|[^=!<>&|])+)$/.exec(s); if (m) return `${m[1]} ${m[2] === "==" ? "!=" : "=="}${m[3]} ${m[4]}`;
  return /^![\w$.()>-]+$/.test(s) ? s.slice(1) : /^not\s+[\w.]+$/.test(s) ? s.replace(/^not\s+/, "") : /^[\w$.>-]+$/.test(s) ? `!${s}` : `not (${s})`;
}
// 메시지마다의 조건을 그릴 글로 정합니다. checks: 오류 검사 상자도 남김, fit: 글자 수 맞춤
// 앞 갈래를 그리지 않는 else if 와 else 에는 앞 조건의 반대를 함께 적습니다. 그러지 않으면 실패했을 때만 하는 일이 언제나 하는 일로 읽힙니다.
function settle(paths, { checks = true, fit = s => s } = {}) {
  const ops = new Map(), gone = new Set(); for (const p of paths) for (const x of p) { if (!ops.has(x.key)) ops.set(x.key, new Set()); ops.get(x.key).add(x.op); }
  const one = x => {
    const drawn = ops.get(x.key), alone = drawn.size < 2, P = x.prior || [], need = P.filter(p => !drawn.has(p.op) && (checks || !p.bad)); let list = null;
    if (x.other && P.length) { if (need.length && !(alone && need.length === 1 && need[0] === P[P.length - 1])) list = P.filter(p => checks || !p.bad).map(p => flip(p.text)); else if (!need.length && alone) list = []; }
    else if (need.length) list = [...need.map(p => flip(p.text)), bare(x.raw)];
    if (!checks && alone) { const all = list || [x.raw], rest = all.flatMap(s => { const q = plain(s); return q === undefined ? [s] : q ? [q] : []; }); if (list || rest.length !== all.length || rest.some((s, i) => s !== all[i])) list = rest; }
    if (!list) return [x];
    if (!list.length) { if (x.kind === "loop") return [x]; gone.add(x.key); return []; }
    return [{ ...x, other: false, text: both(list.map(fit), x.py) }];
  };
  return { paths: paths.map(p => p.flatMap(one)), gone: gone.size };
}
module.exports = { plain, faulty, flip, settle };
