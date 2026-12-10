# 화면과 메인 프로세스 사이의 계약

필드 정의의 원본은 타입 파일이다. 여기에는 목록과 한 줄 설명만 적는다 (CONVENTIONS 6절).

## 이벤트 (메인 → 화면)

타입: [`src/shared/agent-events.ts`](../src/shared/agent-events.ts). 모든 이벤트에 1씩 늘어나는 `seq` 가 붙고, 작업은 `done` 또는 `error` 로 끝난다.

| 이벤트 | 뜻 |
|---|---|
| `step` | 다음 단계로 들어갔다 (`read` → `match` → `calc` → `candidates` → `choose` → `changes` → `review` → `patch` → `verify`) |
| `cursor` | 에이전트(`find`, `calc`, `review`, `edit`)가 이 위치(패널, 칸)를 본다. 화면은 에이전트별 큐에 쌓아 재생한다 |
| `card` | 패턴 후보 카드가 생겼다 |
| `wait` | 사용자 선택을 기다린다. 요청 종류: `include`, `wording`, `interpretation`, `cause`, `outlook`, `apply` ([`src/shared/choices.ts`](../src/shared/choices.ts)) |
| `review-failed` | 검수에서 문제가 나와 수정 목록을 다시 만든다 (최대 3회) |
| `done` | 저장까지 끝났다. 결과 파일 경로 |
| `error` | 실패로 끝났다. `code`: `ABORTED`, `REVIEW_FAILED`, `VERIFY_FAILED`, `UNEXPECTED` |

## 채널 (화면 → 메인)

아직 없다. 실행기([`src/agent/run-report.ts`](../src/agent/run-report.ts))와 선택 대기([`src/agent/choice-broker.ts`](../src/agent/choice-broker.ts))는 준비되어 있고, Electron 틀이 생기면 아래를 붙인다.

| 채널 (예정) | 뜻 |
|---|---|
| `report:run` | 작업 시작 |
| `report:stop` | 작업 멈춤 (`AbortController`) |
| `choice:answer` | `wait` 요청에 대한 사용자 응답. 메인은 Zod로 검사한 뒤 `broker.answer` 로 넘긴다 |
