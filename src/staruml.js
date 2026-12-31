"use strict";
// StarUML 5.0.2 연결. 엔진을 cscript 로 실행하고 이미지를 PNG 로 바꿉니다.
const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
const { execFile } = require("child_process");
const { arrange } = require("./layout"), { skeleton } = require("./frames"), { convert, needs } = require("./convert"), { pages, tooBig, PAGE } = require("./pages");

const ENGINE = path.join(__dirname, "engine", "staruml5_draw.js");
const WINDIR = process.env.SystemRoot || "C:\\Windows";
// StarUML 5 는 32비트 프로그램이라 PC 에 따라 64비트 cscript 로는 연결되지 않습니다. 그때는 32비트로 다시 시도합니다.
const CSCRIPT = process.env.STARUML5_CSCRIPT ? [process.env.STARUML5_CSCRIPT] : ["System32", "SysWOW64"].map(d => path.join(WINDIR, d, "cscript.exe"));
const NO_COM = /^\[중단\].*(0x800a01ad|0x80040154|0x800401f3)/im; // 개체를 만들 수 없음, 등록되지 않은 클래스, 잘못된 클래스 이름
const TIMEOUT = 180000;

async function run(spec, workdir) {
  let r; for (const exe of CSCRIPT.filter((f, i) => !i || fs.existsSync(f))) { r = await runWith(exe, spec, workdir); if (r.ok || !NO_COM.test(r.text)) return r; }
  return { ok: false, text: `${r.text}\nStarUML 에 연결하지 못했습니다. StarUML 5.0.2 가 이 PC 에 설치되어 있는지, StarUML 만 관리자 권한으로 실행한 것은 아닌지 확인하세요.` };
}
function runWith(exe, spec, workdir) {
  // Windows Script Host 는 UTF-8 스크립트를 읽지 못해 UTF-16 으로 바꿔 실행합니다.
  const engine = path.join(workdir, "engine.js"), input = path.join(workdir, "input.json"), logFile = path.join(workdir, "log.txt");
  fs.rmSync(logFile, { force: true });
  fs.writeFileSync(engine, "\uFEFF" + fs.readFileSync(ENGINE, "utf8").replace(/\r?\n/g, "\r\n"), "utf16le");
  fs.writeFileSync(input, JSON.stringify(spec), "utf8");
  return new Promise(resolve => {
    execFile(exe, ["//nologo", "//E:jscript", engine, input, logFile], { timeout: TIMEOUT, windowsHide: true }, (err, stdout, stderr) => {
      let text = "";
      try { text = fs.readFileSync(logFile, "utf16le").replace(/^\uFEFF/, ""); } catch { /* 기록 없음 */ }
      if (err && !text) text = err.killed ? "3분 안에 끝나지 않았습니다. StarUML에 대화상자가 떠 있는지 확인하세요." : `실행 실패: ${err.message}\n${stdout}${stderr}`.trim();
      resolve({ ok: !err, text });
    });
  });
}

let queue = Promise.resolve(); // StarUML 은 한 번에 하나씩만 다룹니다.
function exclusive(fn) { const job = queue.then(fn); queue = job.catch(() => {}); return job; }
async function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "staruml5-"));
  try { return await fn(dir); } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
}

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function bmpToPng(b) {
  if (b.toString("latin1", 0, 2) !== "BM") throw new Error("BMP 가 아닙니다.");
  const off = b.readUInt32LE(10), w = b.readInt32LE(18), hs = b.readInt32LE(22), h = Math.abs(hs), bits = b.readUInt16LE(28);
  if (b.readUInt32LE(30) !== 0 || ![24, 32].includes(bits)) throw new Error(`지원하지 않는 BMP 형식입니다 (${bits}bit).`);
  const bytes = bits / 8, stride = Math.ceil((w * bytes) / 4) * 4, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    let s = off + (hs > 0 ? h - 1 - y : y) * stride, d = y * (w * 3 + 1) + 1;
    for (let x = 0; x < w; x++, s += bytes, d += 3) { raw[d] = b[s + 2]; raw[d + 1] = b[s + 1]; raw[d + 2] = b[s]; }
  }
  const chunk = (type, data) => {
    const t = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(t.length + 8);
    let c = 0xffffffff; for (const v of t) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
    out.writeUInt32BE(data.length, 0); t.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, t.length + 4); return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const fileName = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 80) || "diagram";
function unique(dir, base, ext) { let f = path.join(dir, base + ext); for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${base} (${i})${ext}`); return f; }

// 기록의 [이미지] 줄을 PNG 로 바꿔 저장하고 최종 경로로 고쳐 씁니다.
function collectImages(text, outDir) {
  const images = [];
  const lines = text.split(/\r?\n/).map(l => {
    const m = /^\[이미지\] (.+)\t(.+)$/.exec(l);
    if (!m) return l;
    try { const png = bmpToPng(fs.readFileSync(m[1])), to = unique(outDir, fileName(m[2]), ".png"); fs.writeFileSync(to, png, { flag: "wx" }); images.push(to); return `[이미지] ${to}`; }
    catch (e) { return `[안내] 이미지 변환 실패(${m[2]}): ${e.message}`; }
  });
  return { text: lines.join("\n"), images };
}

// 실패했을 때 무엇이 남았는지에 따라 안내를 달리합니다.
const unsaved = r => /^\[저장 실패\]/m.test(r.text);
function headline(r) {
  if (r.ok && unsaved(r)) return "StarUML 에 그렸지만 파일로 저장하지 못했습니다. 그림은 StarUML 창에만 있습니다.";
  if (r.ok) return "StarUML 에 그렸습니다.";
  if (/^\[성공\]/m.test(r.text)) return "일부만 그렸습니다. 같은 내용을 바로 다시 그리면 중복될 수 있으니 StarUML에서 먼저 확인하세요.";
  return /새 프로젝트를 열지 않았습니다/.test(r.text) ? "그리지 않았습니다. StarUML의 프로젝트는 그대로입니다." : "그리지 못했습니다. StarUML에 빈 모델이 남아 있을 수 있으니 확인하세요.";
}

function draw(a, { imageDir } = {}) {
  return exclusive(() => withTemp(async dir => {
    const sheets = a.diagrams.map(pages), told = sheets.filter(l => l.length > 1).map(l => `[안내] StarUML 화면(${PAGE}x${PAGE})에 다 들어가지 않아 ${l.length}장으로 나눴습니다: ${l.map(g => g.name).join(", ")}`);
    const diagrams = sheets.flat().map((x, i) => {
      const g = { ...arrange(x), ...(imageDir ? { image: path.join(dir, `${i}.bmp`) } : {}) };
      if (g.type === "sequence" && (g.frames.length || g.outline)) { g.skeleton = path.join(dir, `${i}.mfg`); fs.writeFileSync(g.skeleton, skeleton(g), "utf8"); }
      const big = tooBig(g); if (big) told.push(`[안내] ${big}`);
      return g;
    });
    const later = diagrams.some(needs), refs = path.join(dir, "refs.txt"), piece = path.join(dir, "model.mfg"), save = a.save_as ? { saveAs: a.save_as } : {};
    let r = await run({ action: "draw", model: a.model, diagrams, ...save, ...(a.new_project ? { newProject: true } : {}), ...(later ? { later: piece, refs } : {}) }, dir);
    const ids = later && fs.existsSync(refs) ? new Map(fs.readFileSync(refs, "utf16le").replace(/^\uFEFF/, "").split("\r\n").map(l => l.split("\t"))) : new Map();
    if (ids.has("model")) { // 만드는 함수가 없는 도형은 그린 모델을 내보내 바꾼 뒤 다시 가져옵니다.
      const fixed = path.join(dir, "fixed.mfg"); let more;
      try { fs.writeFileSync(fixed, convert(fs.readFileSync(piece, "utf8"), diagrams, ids), "utf8"); more = { fragment: fixed }; } catch (e) { more = { reason: e.message }; }
      const q = await run({ action: "swap", model: ids.get("model"), fresh: ids.get("fresh") === "1", ...save, ...more, diagrams: diagrams.flatMap((g, i) => (ids.has(`${i}.d.`) ? [{ guid: ids.get(`${i}.d.`), name: g.name, image: g.image }] : [])) }, dir);
      r = { ok: r.ok && q.ok, text: [r.text, q.text].filter(Boolean).join("\n") };
    }
    if (told.length) r = { ...r, text: [r.text, ...told].join("\n") };
    return imageDir ? { ...r, ...collectImages(r.text, imageDir) } : { ...r, images: [] };
  }));
}

function exportImages(outDir, name) {
  return exclusive(() => withTemp(async dir => {
    if (!(await isRunning())) return { ok: false, text: "StarUML이 실행되고 있지 않습니다.", images: [] };
    const r = await run({ action: "export", dir, ...(name ? { name } : {}) }, dir);
    return { ...r, ...collectImages(r.text, outDir) };
  }));
}

function isRunning() {
  return new Promise(resolve => execFile(path.join(WINDIR, "System32", "tasklist.exe"), ["/FI", "IMAGENAME eq StarUML.exe", "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 20000 }, (e, out) => resolve(!e && /StarUML\.exe/i.test(out))));
}
async function status() {
  if (!(await isRunning())) return "StarUML: 실행 중이 아님 (그릴 때 자동으로 실행됩니다)";
  const r = await exclusive(() => withTemp(dir => run({ action: "status" }, dir)));
  return `StarUML: 실행 중\n${r.text}`;
}

module.exports = { draw, headline, unsaved, NO_COM, exportImages, status, isRunning, bmpToPng, fileName, unique };
