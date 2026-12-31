"use strict";
// 주석과 문자열 내용을 공백으로 지웁니다. 길이와 줄바꿈은 그대로라 위치를 원본과 맞춰 쓸 수 있습니다.

const PREPROCESSOR = new Set(["c", "cpp", "csharp"]);
const TRIPLE = new Set(["python", "java", "kotlin", "csharp"]);

function mask(src, lang) {
  const out = src.split(""), n = src.length, py = lang === "python", js = lang === "js" || lang === "ts";
  const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " "; };
  const eol = i => { const k = src.indexOf("\n", i); return k < 0 ? n : k; };
  let i = 0, lineStart = true, prev = "";

  function directiveEnd(at) {
    let e = eol(at);
    while (e < n && /\\\r?$/.test(src.slice(at, e))) e = eol(e + 1);
    return e;
  }
  function skipTemplate(at) { // 백틱 문자열. ${ } 안의 중첩까지 건너뜀
    let k = at + 1;
    while (k < n) {
      if (src[k] === "\\") { k += 2; continue; }
      if (src[k] === "`") return k + 1;
      if (src[k] === "$" && src[k + 1] === "{") {
        let depth = 1; k += 2;
        while (k < n && depth) {
          if (src[k] === "`") { k = skipTemplate(k); continue; }
          if (src[k] === "{") depth++;
          if (src[k] === "}") depth--;
          k++;
        }
        continue;
      }
      k++;
    }
    return n;
  }

  while (i < n) {
    const c = src[i], next = src[i + 1];
    if (c === "\n") { lineStart = true; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }

    if (py ? c === "#" : c === "/" && next === "/") { const e = eol(i); blank(i, e); i = e; continue; }
    if (!py && c === "/" && next === "*") {
      const k = src.indexOf("*/", i + 2), e = k < 0 ? n : k + 2;
      blank(i, e); i = e; continue;
    }
    if (c === "#" && lineStart && PREPROCESSOR.has(lang)) {
      let e = directiveEnd(i);
      // #else 쪽은 버립니다. 양쪽을 다 읽으면 중괄호 짝이 맞지 않는 코드가 많습니다.
      if (/^#\s*(else|elif)\b/.test(src.slice(i, e))) {
        let depth = 1, k = e;
        while (k < n && depth) {
          const s = k + 1, t = directiveEnd(s), line = src.slice(s, t);
          if (/^\s*#\s*if/.test(line)) depth++;
          else if (/^\s*#\s*endif/.test(line)) depth--;
          k = t;
        }
        e = k;
      }
      blank(i, e); i = e; continue;
    }
    lineStart = false;

    if (c === '"' || c === "'" || (js && c === "`")) {
      const three = src.substr(i, 3);
      let e;
      if (c === "`") e = skipTemplate(i);
      else if ((three === '"""' && TRIPLE.has(lang)) || (three === "'''" && py)) {
        e = i + 3;
        while (e < n && src.substr(e, 3) !== three) e += src[e] === "\\" ? 2 : 1;
        e = Math.min(n, e + 3);
      } else if (c === '"' && lang === "csharp" && /(@|@\$)$/.test(src.slice(Math.max(0, i - 2), i))) {
        e = i + 1;
        while (e < n) { if (src[e] === '"') { if (src[e + 1] === '"') { e += 2; continue; } break; } e++; }
        e = Math.min(n, e + 1);
      } else if (c === '"' && lang === "cpp" && src[i - 1] === "R") {
        const m = /^"([^(\s]{0,16})\(/.exec(src.substr(i, 20)), k = m ? src.indexOf(`)${m[1]}"`, i) : -1;
        e = k < 0 ? eol(i) : k + m[1].length + 2;
      } else if (c === "'" && (lang === "cpp" || lang === "c") && /[0-9a-fA-F]/.test(src[i - 1] || "") && /[0-9a-fA-F]/.test(next || "")) {
        i++; continue; // C++14 숫자 구분자 1'000
      } else {
        e = i + 1;
        while (e < n && src[e] !== c && src[e] !== "\n") e += src[e] === "\\" ? (src[e + 1] === "\r" ? 3 : 2) : 1;
        e = Math.min(n, src[e] === c ? e + 1 : e);
      }
      blank(i + 1, src[e - 1] === c ? e - 1 : e);
      prev = c; i = e; continue;
    }
    if (js && c === "/" && (prev === "" || "(,=:[!&|?{;+-*%~^>".includes(prev) || /\b(return|typeof|case|in|of)\s*$/.test(src.slice(Math.max(0, i - 12), i)))) {
      let k = i + 1, cls = false;
      while (k < n && src[k] !== "\n") {
        if (src[k] === "\\") { k += 2; continue; }
        if (src[k] === "[") cls = true;
        else if (src[k] === "]") cls = false;
        else if (src[k] === "/" && !cls) break;
        k++;
      }
      if (src[k] === "/") { blank(i + 1, k); prev = "/"; i = k + 1; continue; }
    }
    prev = c; i++;
  }
  return out.join("");
}

module.exports = { mask };
