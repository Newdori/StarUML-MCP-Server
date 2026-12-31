"use strict";
const test = require("node:test"), assert = require("node:assert");
const { mask } = require("../src/analyzer/mask"), { parseFile } = require("../src/analyzer/parse");
const names = (src, file) => parseFile(src, file).functions.map(f => (f.cls ? f.cls + "." : "") + f.name);

test("주석과 문자열은 지우되 길이와 줄은 그대로", () => {
  for (const [lang, src] of [["java", 'a("}{"); // }\n/* { */ b();'], ["python", 's = """\n}{ # x\n"""\nt = 1 # }'], ["csharp", 'var p = @"C:\\"; f("}");'], ["js", "const r = /[\"{]/g; const t = `a ${`}`} {`; f();"], ["c", "#if A\n{\n#else\n{ {\n#endif\n}"]]) {
    const m = mask(src, lang);
    assert.equal(m.length, src.length, lang); assert.equal(m.split("\n").length, src.split("\n").length, lang);
    assert.equal((m.match(/[{]/g) || []).length, lang === "c" ? 1 : 0, `${lang}: ${m}`);
  }
});
test("언어별 함수 찾기", () => {
  assert.deepEqual(names("class A { @X(v={\"a\"}) public int f(int a) throws E { if (a) { g(); } return 1; } }", "A.java"), ["A.f"]);
  assert.deepEqual(names("class A(private val b: B) {\n  fun f(x: Int): Int = b.g(x)\n  fun h() {\n  }\n}", "A.kt").sort(), ["A.f", "A.h"]);
  assert.deepEqual(names("export class A {\n  constructor(private b: B) {}\n  async f(): Promise<void> { }\n}\nexport const g = async (x: number) => { };\nfunction h() {}", "a.ts").sort(), ["A.constructor", "A.f", "g", "h"]);
  assert.deepEqual(names("class A:\n    def f(self):\n        def inner():\n            pass\n        return 1\n\ndef g(a,\n      b):\n    pass", "a.py"), ["A.f", "inner", "g"]);
  assert.deepEqual(names("static struct x t[] = { {1} };\nint f(void) { while (1) { } return 0; }\nstruct s *g(int a)\n{\n}", "a.c"), ["f", "g"]);
  assert.deepEqual(names("namespace n { A::A(int x) : y(x) { }\nint A::f() const { return 1; } }", "a.cpp"), ["A.A", "A.f"]);
  assert.deepEqual(names("class A { void On(object sender, EventArgs e) { } int P => 1; int F(int x) => x; }", "a.cs").sort(), ["A.F", "A.On"]);
});
test("깨진 코드에서도 멈추지 않음", () => {
  for (const f of ["a.java", "a.ts", "a.py", "a.c", "a.cs", "a.kt", "a.cpp"]) for (const s of ["", "{", "}}}}", "((((", "class", "class A { void f( { ", "'\"`", "def f(", "/*", "#if"]) assert.ok(parseFile(s, f), f + s);
});
test("주석: Doxygen 설명, 함수 묶음의 제목, 파일의 책임", () => {
  const { parseFile: P } = require("../src/analyzer/parse"), fn = r => r.functions.map(f => [f.name, f.doc, f.section]);
  const c = P("/**\n * @file m.c\n * @brief 시각을 보정한다.\n */\n#include <a.h>\n\n/* 수신 처리 */\n/**\n * @brief 메시지를 검사한다.\n * @param[in] a 값.\n */\nint Check(int a) {\n  return a;\n}\n\n/** 값을 읽는다. */\nint Read(void) {\n  return 1;\n}\n\n// ===== 보정 =====\n// 시계를 맞춘다.\n// 두 번째 줄\nvoid Fix(void) {\n  Read();\n}\n", "m.c");
  assert.equal(c.doc, "시각을 보정한다."); assert.deepEqual(fn(c).slice(0, 2), [["Check", "메시지를 검사한다.", "수신 처리"], ["Read", "값을 읽는다.", "수신 처리"]]); assert.equal(fn(c)[2][0], "Fix");
  assert.equal(P("/* Copyright 2020 Foo. License: MIT */\n#include <a.h>\nint f(void) {\n  return 1;\n}\n", "a.c").doc, ""); assert.equal(P("/** 첫 함수. */\nint f(void) {\n  return 1;\n}\n", "b.c").doc, "", "첫 함수의 설명은 파일의 설명이 아니다", "a.c");
  const { headerDocs } = require("../src/analyzer/parse"); assert.deepEqual([...headerDocs("/* 파일 머리말 */\n#ifndef A\n/** 값을 쓴다. */\nint Write(int a);\n/**\n * @brief 읽는다.\n */\nextern const char *Read(void);\nint Bare(int a);\n// 콜백\ntypedef int (*cb)(int);\n#endif\n")], [["Write", "값을 쓴다."], ["Read", "읽는다."]]);
  assert.equal(P("\"\"\"주문을 처리한다.\"\"\"\nimport os\ndef f():\n    pass\n", "p.py").doc, "주문을 처리한다.");
});
