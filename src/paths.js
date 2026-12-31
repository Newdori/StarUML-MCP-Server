"use strict";
// 도구가 받는 경로 검사. 서버는 StarUML 이 있는 Windows PC 에서 돌기 때문에 그 PC 의 경로만 쓸 수 있습니다.
// path.isAbsolute 는 /sessions/… 같은 가상 환경 경로도 통과시켜 C:\sessions 에 폴더를 만들 수 있으므로 쓰지 않습니다.
const path = require("path");

const isFullPath = p => typeof p === "string" && (process.platform === "win32" ? /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(p) : path.isAbsolute(p));
const HINT = "이 PC 의 Windows 경로로 적으세요(예: C:\\work\\my-project). /sessions/… 나 /mnt/… 같은 경로는 쓸 수 없습니다.";

module.exports = { isFullPath, HINT };
