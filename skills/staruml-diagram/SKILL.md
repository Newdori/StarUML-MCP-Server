---
name: staruml-diagram
description: StarUML 5.0.2에 UML 다이어그램(유스케이스, 시퀀스, 활동, 클래스)을 그리는 방법. 사용자가 StarUML, UML, .uml 파일, 유스케이스·시퀀스·활동·클래스 다이어그램을 그려 달라거나 소스를 분석해 다이어그램으로 만들어 달라고 할 때 사용합니다.
---

# StarUML 다이어그램 그리기

반드시 `staruml5` MCP 서버의 도구로 그립니다. 도구가 StarUML을 실행해 그리므로 배치와 색은 신경 쓰지 않아도 됩니다.

1. `project_scan`에 프로젝트 폴더의 Windows 경로를 넣어 진입점을 봅니다. 클래스 다이어그램이면 `project_classes`를 씁니다.
2. `diagram_draft`에 `types`와 `entries`를 넣어 초안을 만듭니다. 초안 번호(예: `D1`)와 항목 번호가 나옵니다.
3. `staruml_draw`에 `draft_id`를 넣어 그립니다. 코드 그대로인 이름은 `labels`에 번호와 새 이름을 넣어 바꿉니다.

예:

```
diagram_draft  {"project_root": "C:\\work\\shop", "types": ["sequence"], "entries": ["E1"]}
staruml_draw   {"draft_id": "D1", "labels": {"1.f2": "선결제 주문"}}
```

## 더 넣을 수 있는 것

- 시퀀스의 조건과 반복은 초안에 `f` 번호로 나오고 alt·opt·loop 상자로 그려집니다.
- 메모: `staruml_draw`의 `notes`. 예: `[{"target": "1.m4", "text": "재고가 모자라면 예외"}]`
- 스윔레인: `staruml_draw`의 `lanes`. 예: `[{"name": "주문 서버", "items": ["2.A1", "2.A2"]}, {"name": "결제사", "items": ["2.A3"]}]`. 작업(`A` 번호)은 빠짐없이 넣습니다.
- 초안에 없는 항목은 `staruml_draw_custom`으로 그립니다: include·extend, 비동기·생성·소멸 메시지, par·break 상자, sd 프레임, 하위 활동, 동시 실행 막대, 객체 흐름, 신호, 포트, 파트, 연관 클래스, 패키지, 객체와 링크.
- 컴포넌트, 배치, 상태, 협력 다이어그램은 그리지 못합니다. 요청받으면 그렇다고 알립니다.

## 조건, 반복, 동시 실행

초안(`diagram_draft`)은 아래 규칙대로 상자를 만들어 줍니다. `staruml_draw_custom`으로 직접 적을 때는 반드시 지킵니다.

- 초안으로 그릴 수 있으면 초안을 씁니다. `staruml_draw_custom`은 초안으로 안 될 때만 씁니다.
- 조건이나 반복이 하나라도 있으면 전부 `frames`에 적습니다. 메시지에 `branch`나 `loop`를 적지 않습니다.
- 한 번에 하나만 실행되는 갈래(if / else if / else, switch)는 `alt` 하나의 `operands`에 차례로 넣습니다. 갈래마다 `opt`를 만들지 않습니다.
- else는 `그 외`로 적고 같은 `alt`의 마지막 칸에 넣습니다.
- 서로 무관한 `if`는 각각 `opt`로 만듭니다.
- 겹친 조건은 코드의 안팎 순서대로 상자를 겹치고 바깥 상자를 먼저 적습니다. "A 이고 B"로 합치지 않습니다.
- 상자의 범위에는 그 갈래에서 일어난 안쪽 호출과 응답까지 넣습니다.
- 활동 다이어그램에서 조건으로 갈라지면 `decision`, 동시에 실행되면 `fork`를 둡니다. 작업에서 화살표 두 개를 바로 내지 않습니다.

`project_trace`는 상자를 `┌ alt [조건]`, `├ [다음 갈래]`로 보여 줍니다. 그 묶음을 그대로 `frames`로 옮깁니다. 예:

```json
"frames": [
  { "type": "alt", "operands": [
    { "guard": "카드", "first": 2, "last": 3 },
    { "guard": "계좌이체", "first": 4, "last": 5 },
    { "guard": "그 외", "first": 6, "last": 6 }
  ] }
]
```

## 하지 말 것

- `.uml` 파일을 직접 만들거나 고치지 않습니다. 파일 쓰기 도구도, 스크립트도 안 됩니다. 그림과 모델의 연결이 빠져 도형에 M 표시가 붙고, 바탕이 하얗게 되고, 편집할 때 `Access violation` 오류가 납니다.
- 파일로 저장해 달라고 하면 `staruml_draw`의 `save_as`에 경로를 넣습니다.
- "파일로 저장하지 못했습니다"가 나오면 사내 보안 프로그램이 StarUML의 저장을 막은 것일 수 있습니다. 그림은 StarUML 창에 그대로 있으므로 다시 그리지 않습니다. 다른 확장자로 저장해 `.uml`로 바꾸거나 스크립트로 복사하지 않고, 도구가 알려 준 안내를 사용자에게 전합니다.
- 전에 그린 것을 다시 그릴 때는 `staruml_draw`의 `definition`에 저장된 정의(`.json`) 파일을 넣습니다.
- 위 도구가 보이지 않거나 실패하면 다른 방법으로 대신하지 않습니다. 도구가 연결되지 않았다는 사실이나 오류 문구를 사용자에게 그대로 알립니다.
