# StarUML 5 MCP 서버

Claude 앱이 프로젝트 소스를 분석해 **StarUML 5.0.2**에 UML 다이어그램을 그리게 해 주는 MCP 서버입니다.
설치만 하면 되고 설정할 것은 없습니다.

| 종류 | 요청 예 |
|---|---|
| 유스케이스 | "C:\work\my-project의 유스케이스 다이어그램 그려줘" |
| 시퀀스 | "주문 생성 흐름을 시퀀스로 그려줘" |
| 활동 | "주문 취소 처리 과정을 활동 다이어그램으로" |
| 클래스(상세) | "주문 관련 클래스 다이어그램 그려줘" |
| 클래스(개략) | "개략 클래스 다이어그램 그려줘" (이름과 관계만) |

예시 결과: [docs/sample](docs/sample/)

## 동작 방식

```
사용자 ──요청──▶ Claude 앱 (분석과 설계)
                   │  도구 호출
                   ▼
                이 MCP 서버 ──▶ ① 소스 조사 (진입점, 호출 순서, 분기, 클래스 + 줄 번호)
                               ② 다이어그램 정의 초안 → Claude가 이름과 조건을 다듬음
                               ③ 소스와 대조 검사
                               ④ 자동 배치 후 StarUML 5.0.2에 그림 (+ PNG 저장)
```

③에서 소스에 없는 메서드나 클래스가 나오면 그리지 않고 Claude에게 고치게 합니다.
액터와 유스케이스의 연결처럼 소스만으로 확정할 수 없는 것은 "근거 없는 추정"으로 따로 알려 줍니다.

이 서버는 네트워크에 접속하지 않습니다. 소스에서 찾은 내용은 도구의 결과로 Claude 앱에 전달되고, **Claude 앱이 쓰는 모델로 전송됩니다.**

## 준비

- Windows, StarUML 5.0.2, Node.js 18 이상
- StarUML과 Node.js는 **Claude 앱과 같은 PC에** 있어야 합니다. 클라우드 세션, WSL, SSH로 연결한 다른 PC에서는 StarUML을 다룰 수 없습니다.
- `npm install`은 필요 없습니다. 외부 패키지를 쓰지 않습니다.

## 설치

### Claude 앱

플러그인 화면에서 마켓플레이스 `Newdori/StarUML-MCP-Server`를 추가하고 `staruml5`를 설치합니다.

인터넷이 안 되는 PC에서는 파일로 설치합니다.

1. 인터넷이 되는 PC에서 이 저장소의 **Code > Download ZIP**으로 zip 파일을 받습니다.
2. zip 파일을 오프라인 PC로 옮깁니다.
3. Claude 앱의 플러그인 화면에서 **Add > Upload plugin**을 누르고 그 zip 파일을 고릅니다.

관리자가 여러 PC에 배포할 때는 압축을 푼 폴더를 각 PC의 `C:\Program Files\Claude\org-plugins\staruml5`에 복사하고 Claude 앱을 다시 실행합니다. 이 방법은 Code 탭에는 적용되지 않을 수 있습니다.

### Claude Code

```
/plugin marketplace add Newdori/StarUML-MCP-Server
/plugin install staruml5@staruml5-tools
```

### 직접 등록

플러그인을 쓸 수 없는 환경에서는 MCP 설정 파일에 추가합니다. Claude 앱의 일반 채팅에서는 `claude_desktop_config.json`에 넣습니다. 플러그인과 함께 쓰면 도구가 두 번 나옵니다.

```json
{
  "mcpServers": {
    "staruml5": {
      "command": "node",
      "args": ["C:\\내려받은 폴더\\src\\server.js"]
    }
  }
}
```

### 설치 확인

새 대화에서 "StarUML 연결 상태 확인해줘"라고 요청합니다. 도구가 보이지 않으면 다음을 확인하세요.

- 명령 프롬프트에서 `node --version`이 18 이상으로 나오는지. Node.js를 새로 설치했다면 Claude 앱을 완전히 종료했다가 다시 실행합니다.
- 일반 채팅이 아니라 작업(Cowork) 화면이나 Code 탭인지. 일반 채팅은 앱에 따라 플러그인의 MCP 서버를 불러오지 않습니다.
- 사내 정책으로 플러그인 업로드(`userPluginUploadsEnabled`)나 로컬 MCP 서버(`isLocalDevMcpEnabled`)가 꺼져 있지 않은지. 관리자에게 문의하세요.
- 도구는 보이는데 StarUML에 연결되지 않으면, StarUML만 관리자 권한으로 실행한 것은 아닌지. 두 프로그램의 권한이 같아야 합니다.

## 쓰는 방법

분석할 폴더를 Windows 경로로 알려 주고 원하는 그림을 말하면 됩니다.

> C:\work\my-project에서 주문 생성 기능을 시퀀스와 활동 다이어그램으로 그려줘. PNG는 C:\work\uml에 저장해줘.

StarUML 프로젝트를 다룰 때의 규칙:

- 기본은 **열려 있는 프로젝트에 새 모델을 추가**하는 것이고, 저장은 하지 않습니다.
- 저장하지 않은 변경이 있으면 새 프로젝트를 열지 않고 멈춥니다.
- 이미 있는 파일은 덮어쓰지 않습니다.

## 도구

Claude가 알아서 고르므로 외울 필요는 없습니다.

| 도구 | 하는 일 |
|---|---|
| `project_scan` | 진입점 목록(HTTP, 화면 이벤트, 스케줄, 메시지, main 등) |
| `project_trace` | 진입점 하나의 호출 순서, 분기 흐름, 관련 코드 |
| `project_classes` | 클래스의 속성, 메서드, 관계 |
| `diagram_draft` | 소스에서 다이어그램 정의 초안을 만듦. `draw: true`면 다듬지 않고 바로 그림 |
| `staruml_validate` | 정의가 소스와 맞는지 검사 |
| `staruml_draw` | 정의를 검사하고 StarUML에 그림. PNG와 정의(JSON) 저장, 새 프로젝트로 저장 가능 |
| `staruml_export` | 열려 있는 다이어그램을 PNG로 저장 |
| `staruml_status` | StarUML 연결 확인 |

## 명령줄에서 쓰기

Claude 없이 StarUML 연결을 확인하거나 초안을 바로 그릴 때 씁니다. 이름은 코드에 적힌 그대로 나옵니다.

```powershell
node src/cli.js status
```
```powershell
node src/cli.js scan C:\work\my-project
```
```powershell
node src/cli.js draft C:\work\my-project --types sequence,class --entries E1 --out C:\work\uml
```

전체 옵션은 `node src/cli.js --help`에 있습니다.

## 지원 언어

Java, Kotlin, C#, Python, JavaScript/TypeScript, C, C++

진입점으로 알아보는 것: Spring, Servlet, ASP.NET, WinForms/WPF 이벤트, Express, Fastify, NestJS, Next.js, FastAPI, Flask, Django, Celery, PyQt, Qt(`connect`, `on_…` 슬롯), MFC 메시지 맵, `main`.
표시가 없는 라이브러리는 다른 곳에서 부르지 않는 함수를 진입점으로 봅니다.

## 한계

- 정적 분석이라 리플렉션, 런타임에 정해지는 호출, 매크로로 만든 코드는 따라가지 못할 수 있습니다.
- 인터페이스 구현체가 여러 개면 하나를 골라 추적하고 어떤 것을 골랐는지 알려 줍니다.
- StarUML 5의 자동화 기능으로는 시퀀스의 alt/loop 상자를 만들 수 없어 메시지 앞에 `[조건]`, `*[반복]`으로 표시합니다.
- 테스트 폴더와 빌드 결과물, 1MB가 넘는 파일은 분석하지 않습니다.
- 이름과 설명의 품질은 Claude 앱이 쓰는 모델에 따라 달라집니다.

## 배포

1. `package.json`과 `.claude-plugin/plugin.json`의 `version`을 함께 올립니다. 올리지 않으면 Git으로 설치한 사용자는 이전 버전을 계속 씁니다.
2. `npm test`를 통과하는지 확인하고 저장소에 올립니다.
3. 오프라인 PC에는 zip 파일을 새로 받아 전달합니다.

`.claude-plugin/marketplace.json`의 `owner.name`은 배포하는 팀이나 회사 이름으로 바꾸세요.

## 개발

```powershell
npm test
```
```powershell
npm run test:staruml
```

`test:staruml`은 실제 StarUML에 "E2E 시험" 모델을 추가합니다(저장하지 않음). Download ZIP 파일에는 테스트가 빠져 있으니 `git clone`으로 받으세요.

| 위치 | 내용 |
|---|---|
| `.claude-plugin/` | 플러그인 정보와 설치 목록 |
| `src/server.js`, `src/cli.js` | MCP 서버, 명령줄 |
| `src/draft.js` | 다이어그램 정의 초안 |
| `src/analyzer/` | 소스 분석 |
| `src/validate.js`, `src/layout.js` | 소스 대조 검사, 자동 배치 |
| `src/staruml.js`, `src/engine/` | StarUML 연결과 그리기 |

## 라이선스

[MIT](LICENSE)

StarUML은 이 저장소에 포함되어 있지 않으며, StarUML 자체의 라이선스(GPL)를 따릅니다.
