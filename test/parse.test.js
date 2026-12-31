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
