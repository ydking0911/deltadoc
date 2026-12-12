<p align="center">
  <img src="resources/logo.svg" alt="" width="96">
</p>

<h1 align="center">deltadoc</h1>

<p align="center">
  <b>숫자는 코드가, 판단은 사람이.</b><br>
  이번 분기 수치와 지난 분기 보고서를 넣으면, 내가 고른 것만 같은 양식의 이번 분기 보고서가 됩니다.
</p>

<p align="center">
  <img src="docs/design/screens/work.png" alt="작업 화면: 왼쪽 원본 수치, 가운데 고치는 중인 보고서, 오른쪽 패턴 카드와 선택지" width="920">
</p>

<p align="center">
  Electron 45 · React 19 · TypeScript · kordoc · ECharts
</p>

기업의 분기 수치와 지난 분기 보고서를 넣으면, 바뀐 수치에서 **패턴 후보**를 보여주고, **사용자가 고른 것만** 지난 분기 양식 그대로 이번 분기 보고서에 옮겨 주는 데스크톱 프로그램입니다.

> 상태: 영상 발표용 PoC. 합성 샘플(한빛)로 넣기 → 고르기 → HWPX 저장까지 앱에서 돕니다. 원인·전망 후보는 아직 저장해 둔 예시 응답을 재생합니다. 설계는 [기획서 v0.2](docs/planning/기획서-v0.2.md)를 봅니다.

## 바로 실행

```bash
npm ci
npm run dev      # Electron 앱
npm run demo     # 웹 데모 (http://localhost:5200)
npm run check    # 타입 검사 + 테스트
npm run demo:build  # 웹 데모 정적 파일 (demo/dist)
npm run demo:server # 웹 데모 + AI 후보 서버 (http://localhost:8787)
```

앱이 뜨면 **샘플 → 한빛**을 누르고 **시작**을 누릅니다. 카드마다 숫자 키로 고르고, Enter로 넣거나 반영하고, Esc로 뺍니다.

## 세 화면

| ① 넣기 | ② 고르기 | ③ 저장 |
|---|---|---|
| <img src="docs/design/screens/input.png" alt="넣기 화면" width="300"> | <img src="docs/design/screens/work.png" alt="고르기 화면" width="300"> | <img src="docs/design/screens/save.png" alt="저장 화면" width="300"> |
| 수치 파일(xlsx·csv)과 지난 분기 보고서(hwpx·md), 메모를 넣는다 | 패턴 카드를 보고 넣을지, 표현, 해석, 원인, 전망을 고른다. 바뀔 곳은 보고서에 미리 보인다 | 지난 분기와 나란히 놓고 바뀐 곳을 확인한 뒤 같은 양식의 HWPX로 저장한다 |

## 왜 만드나

분기마다 같은 양식의 보고서를 쓰는 담당자는 지난 보고서를 복사하고, 숫자를 옮기고, 무엇을 강조할지 고르고, 문장을 고친 뒤 다시 확인합니다. 옮기고 고치는 일은 반복이고, 무엇을 강조할지는 판단입니다. AI에 통째로 맡기면 그 판단까지 AI가 해 버리고, 그럴듯한 강조점이 섞여 들어가도 알아채기 어렵습니다. deltadoc은 판단은 사람에게 남기고 나머지를 대신합니다.

## 원칙

- **판단은 사용자가 원본 출처를 보고 한다.** AI는 수치에서 패턴 후보를 찾아 그래프로 보여 주고, 고를 것과 표현, 해석, 원인, 전망을 묻습니다. 모든 후보는 원본 파일의 셀이나 문단을 가리키고, 누르면 원본이 강조됩니다. AI가 임의로 보고서에 넣지 않습니다.
- **원인과 전망은 지어내지 않는다.** 원인과 전망은 숫자에 없습니다. 사용자가 준 자료(지난 분기 보고서, 메모)에 있는 문장만 출처와 함께 후보로 내고, 없으면 사용자에게 묻습니다.
- **숫자는 코드가 계산한다.** 증감, 증감률, 합계는 LLM이 계산하지 않습니다. LLM은 코드가 만든 수치를 받아 문장만 씁니다. 초안의 숫자가 계산 결과에 있는지 코드로 검사합니다.
- **원본 양식을 지킨다.** 새 문서를 만들지 않고 지난 분기 파일의 사본을 고칩니다.
- **진행 상황이 보여야 한다.** 에이전트가 무엇을 하는지 화면에서 바로 보여 줍니다.

## 보고서 문장의 네 부분

실제 사업보고서와 IR 자료의 실적 설명은 네 부분으로 되어 있습니다. deltadoc은 부분마다 후보를 다르게 내고, 고르는 것은 모두 사용자입니다.

| 부분 | 예 | 후보를 내는 곳 | 근거 |
|---|---|---|---|
| 수치 사실 | 영업이익 전분기 대비 38.2% 감소 | 코드 | 계산 결과 |
| 해석 | 매출은 늘었지만 비용이 더 늘어 이익률이 떨어졌다 | 코드 계산 + AI 후보 | 계산 결과 ID |
| 원인 | 신규 사업 준비로 외주비가 늘었다 | AI가 사용자 자료에서 찾음 | 출처 문장 |
| 전망·계획 | 다음 분기에 비용 효율화를 이어 간다 | AI가 사용자 자료에서 찾음 | 출처 문장 |

자세한 내용은 기획서 v0.2의 2.1절과 5·6절을 봅니다.

## 화면: 에이전트 커서

작업 화면은 세 패널입니다.

| 패널 | 내용 |
|---|---|
| 왼쪽 | 수치 표 (항목, 지난 분기, 이번 분기, 전분기 대비, 전년 동기 대비) |
| 가운데 | 고치는 중인 보고서 (지난 분기 양식) |
| 오른쪽 | 패턴 후보 카드(그래프)와 선택지 (표현, 해석, 원인, 전망) |

카드마다 패턴에 맞는 그래프를 코드 규칙으로 골라 붙입니다. 급변은 막대 비교, 추이는 꺾은선, 기여도는 폭포, 구성비는 원그래프를 씁니다. 원그래프는 조건이 맞을 때만 쓰고, 값이 많은 분포에는 박스플롯을 씁니다. 그래프를 누르면 원본 수치 파일의 그 셀이 강조됩니다. 그래프로 이해하고, 원본으로 확인하고, 고릅니다. 규칙 전체는 기획서 v0.2의 5.3절에 있습니다.

에이전트마다 **역할별 색 커서**를 둡니다. 커서 옆 이름표와 화면 위 범례에 같은 색과 이름을 씁니다.

| 색 | 역할 | 하는 일 |
|---|---|---|
| 파랑 | 수치 찾기 | 실적 표와 지난 보고서를 읽고, 지난 보고서와 메모에서 원인·전망 후보 문장을 찾는다 |
| 초록 | 계산 | 증감과 증감률을 코드로 계산하고 패턴·해석 후보를 만든다 |
| 주황 | 검수 | 보고서 문장의 숫자를 계산 결과와 대조한다 |
| 분홍 | 문서 고치기 | 사용자가 고른 내용을 보고서에 옮긴다 |
| 흰색 | 나(사용자) | 패턴, 표현, 해석, 원인, 전망을 고르고 승인한다 |

흐름:
1. 수치 찾기가 표의 행을 읽으면 그 행에 읽은 표시가 남습니다.
2. 계산이 증감 칸을 채웁니다.
3. 오른쪽에 패턴 후보 카드가 뜹니다. 카드에는 찾은 에이전트의 색이 붙습니다.
4. 사용자가 카드를 고르고, 문장 표현 선택지(A/B/C) 중 하나를 누릅니다. 이어서 해석, 원인, 전망 후보를 고르거나 직접 쓰거나 비웁니다. 원인·전망 후보를 가리키면 출처 문장이 강조됩니다.
5. 문서 고치기가 보고서에 문장을 씁니다.
6. 검수가 문장 옆에 체크 배지를 붙입니다. 어긋나면 주황 표시를 남기고 수정 단계로 돌아갑니다.

데모 영상: [docs/design/agent-cursor-demo-v0.2.mp4](docs/design/agent-cursor-demo-v0.2.mp4) (데모 v0.2, 합성 데이터, 26초). 같은 장면을 브라우저에서 보려면 [docs/design/agent-cursor-demo-v0.2.html](docs/design/agent-cursor-demo-v0.2.html)을 엽니다.

## 처리 단계

| 단계 | 하는 일 | 누가 |
|---|---|---|
| 1. 읽기 | 수치 파일(xlsx·csv)과 지난 분기 보고서를 읽는다 | 수치 파일은 exceljs(셀 주소 유지), 보고서는 kordoc `parse` |
| 2. 항목 맞추기 | 수치 표와 보고서의 항목을 짝짓고(영업수익 = 매출), 원문에 글자 그대로 있는지 확인한다 | 코드 + LLM |
| 3. 계산 | 증감, 증감률, 이익률을 계산한다 | 코드 |
| 4. 후보 만들기 | 패턴 후보(코드 규칙), 해석 후보(코드 계산 + LLM), 원인·전망 후보(LLM이 사용자 자료에서)를 만들고 근거를 검사한다 | 코드 + LLM |
| 5. 선택 | 사용자가 패턴, 표현, 해석, 원인, 전망을 고른다 | 사용자 |
| 6. 수정 목록 | 고칠 곳과 새 문장을 만든다. 문장의 숫자는 계산 결과에서만 온다 | 코드 + LLM 다듬기 |
| 7. 검수 | 수정 목록의 숫자와 출처를 대조하고, 고르지 않은 문장이 없는지 본다. 틀리면 6으로 돌아간다 (최대 3회) | 코드 |
| 8. 문서 고치기 | 지난 분기 파일의 사본에 수정 목록을 반영한다 | 형식별 담당 |
| 9. 결과 확인 | 만든 파일을 다시 읽어 숫자를 대조하고, 고치지 않은 곳이 바뀌지 않았는지 본다 | kordoc `parse` + 코드 |

LLM은 2·4·6단계의 정해진 네 곳에서 후보를 내기만 합니다. 단계 순서는 코드가 정하고 갈림길은 사용자가 고르므로 에이전트 프레임워크를 쓰지 않습니다. API 키가 없으면 네 곳을 끄고 코드 해석, 템플릿, 직접 쓰기만으로 돕니다.

형식별 담당:

| 형식 | 방법 |
|---|---|
| HWPX | kordoc |
| DOCX | Claude API의 docx 스킬 |
| EXCEL | 엑셀 라이브러리 |

## 데이터

**저장소에는 합성 데이터만 둡니다** (CONVENTIONS 8절). 실제 업무 문서는 커밋하지 않습니다.

- **참고 자료 (커밋 안 함):** `data/` 에 실제 기업 공시 자료(11개 기업, 2024년 분기 IR·사업보고서·재무제표)를 두고 `.gitignore` 로 뺐습니다. 팀원에게는 압축 파일로 따로 전달합니다. 대부분 PDF이고, 바로 읽을 수 있는 수치 파일은 카카오 xlsx(2024 1~4Q)와 기아 csv(2022~2025 연간)입니다.
- **저장소 데이터 (합성):** 카카오 xlsx와 같은 구조(항목 × 연간·분기)의 가상 기업 수치와, IR 분기 실적 요약을 본뜬 지난 분기 보고서를 만듭니다.
- **그래프 미리보기 (로컬 전용):** `npm run preview:data` (카카오 xlsx) 또는 `npm run preview:data -- kia` (기아 csv)가 `data/` 의 실제 수치로 (`-- hanbit` 은 저장소의 합성 수치 파일로, `data/` 없이도 됩니다) 패턴 카드와 해석 후보를 만들어 `data/.preview/` 에 쓰고(커밋 안 됨), `npm run preview:charts` 가 http://localhost:5199 에 원본 시트와 카드를 나란히 띄웁니다. 그래프나 해석 문장을 누르면 원본 셀이 강조됩니다. `hanbit` 은 합성 3분기 보고서를 지난 보고서로 써서 가운데에 보고서 미리보기를 띄웁니다. 카드의 A·B 문장을 누르면 보고서에 들어가고, 바뀐 곳은 초록, 지난 값이 남은 곳은 주황으로 보이며, 바뀐 칸을 누르면 근거 셀이 강조됩니다 (다른 데이터는 `npm run preview:data -- kakao 지난보고서.md` 처럼 마크다운을 넘기면 됩니다). 만들 때 모든 원본 위치가 실제 셀과 글자까지 같은지 확인합니다.

자세한 내용은 기획서 v0.2의 8절을 봅니다.

## 앱과 웹 데모

- **앱 (Electron):** `npm ci` 뒤 `npm run dev`. 웹 데모와 같은 화면(`src/renderer`)과 같은 실행기를 쓰고, 파일 읽기·실행·저장은 메인 프로세스가 합니다. 지난 분기 보고서로 HWPX를 넣으면 kordoc으로 읽고, 고른 것을 같은 양식의 사본에 반영해 HWPX로 저장합니다 ("샘플: 한빛"이 HWPX 샘플). 원인·전망 후보는 아직 웹 데모처럼 저장해 둔 예시 응답을 재생합니다. Claude API를 붙일 때 키는 저장소 루트의 `.env` 에 둡니다 (`.env.example` 참고).
- **웹 데모:** `npm run demo` → http://localhost:5200 (서버에 올리는 방법은 아래 "웹 데모 배포"). 기획서 4절의 ① 넣기 → ② 작업(원본 수치 · 보고서 · 카드와 선택지, 에이전트 커서) → ③ 저장 화면을 실제 실행기(`runReport` + `codeDeps`)로 돌립니다. "샘플 넣기"는 합성 수치와 합성 3분기 보고서를 넣고, 내 xlsx·csv와 보고서 마크다운도 넣을 수 있습니다. 앱과 다른 점: 보고서는 HWPX 대신 마크다운(kordoc이 바꾼 모양)을 넣고 결과도 마크다운으로 내려받으며, LLM 네 곳은 데모 서버(`npm run demo:server`, 8787)가 키를 들고 대신 부릅니다. 서버가 없거나 키가 없거나 호출 한도를 넘으면 코드 후보만 나오고, 한빛 예시 메모일 때만 저장해 둔 원인·전망 응답을 재생합니다.

## 웹 데모 배포

심사관이 설치 없이 자기 파일을 넣어 볼 수 있게 웹 데모를 개인 서버에 올립니다. 이미지 하나(Node)가 웹 데모 정적 파일과 데모 서버(`server/`)를 함께 냅니다. 데모 서버는 LLM 키를 들고 LLM 네 곳을 대신 부릅니다. 지시문은 서버에만 있고, 브라우저는 자료만 보냅니다(`src/shared/ai-api.ts`).

```bash
npm run demo:build && npm run demo:server     # http://localhost:8787 (키는 .env.local 의 OPENAI_API_KEY)
docker build -t deltadoc-demo .               # 이미지 (Dockerfile)
docker run --rm -p 8080:8080 --env-file .env.local deltadoc-demo
```

`npm run demo`(5200)로 화면을 고치면서 볼 때는 `npm run demo:server` 를 함께 띄우면 `/api` 가 8787로 이어집니다.

**AI 하루 예산.** 모든 방문자를 합쳐 AI에 **하루(한국 시간) $8**까지만 씁니다. 호출마다 받은 입력·출력 토큰 수에 `config/llm.json`의 단가(gpt-5.5: 100만 토큰당 입력 $5, 출력 $30)를 곱해 쌓고, $8에 닿으면 자정까지 새 실행과 호출을 받지 않습니다. 이미 보낸 호출은 끊지 않아 동시에 돌던 만큼 조금 넘을 수 있습니다. 실행 한 번(누리 기준)이 약 $0.37이라 하루 약 20번입니다. 실행 하나는 호출 80번, 60분까지 씁니다(남용 방지). 예산을 다 썼거나 키가 없으면 AI 없이 코드 후보만으로 끝까지 돕니다. 남은 예산과 자료가 어디로 가는지는 넣기 화면에 보입니다. 사용액은 Docker 볼륨 `deltadoc-demo-data`의 `/data/ai-budget.json`에 남아 배포·재시작해도 이어 셉니다. 바꾸려면 환경 변수 `DEMO_AI_USD_PER_DAY`, `DEMO_AI_CALLS_PER_RUN`, `DEMO_AI_RUN_MINUTES` 를 씁니다. 모델 단가가 바뀌면 `config/llm.json`의 `price`도 고칩니다. OpenAI 대시보드의 프로젝트 예산도 같이 걸어 두면 한 겹 더 막힙니다.

- **CI** (`.github/workflows/ci.yml`): PR과 `dev`·`main` 푸시마다 `npm run check` 와 `npm run demo:build`.
- **CD** (`.github/workflows/deploy-demo.yml`): `main` 에 머지되면 이미지를 `ghcr.io/ydking0911/deltadoc-demo` 에 올리고, SSH로 서버에 들어가 `deploy/demo-up.sh` 로 `deltadoc-demo` 컨테이너를 바꿉니다. Actions 탭의 **Deploy demo → Run workflow** 로 손으로도 돌립니다.

### 처음 한 번 준비

서버(Docker가 도는 Linux):

1. 배포용 사용자가 `docker` 를 sudo 없이 쓸 수 있게 한다: `sudo usermod -aG docker <사용자>` 뒤 다시 로그인.
2. 배포용 SSH 키를 만들어 공개 키를 서버의 `~/.ssh/authorized_keys` 에 넣는다. 비밀번호 로그인은 끄는 것이 좋다.
3. 공유기에서 SSH 포트와 데모 포트(기본 8080)를 서버로 포트포워딩한다. 서버에 `ufw` 가 켜져 있으면 두 포트를 연다.
4. LLM 키를 서버의 `~/deltadoc-demo.env` 에 둔다. 키는 GitHub을 거치지 않는다. 키나 한도를 바꾸면 컨테이너를 다시 만들어야 반영되므로(`docker restart` 로는 안 된다) Actions에서 Deploy demo를 다시 돌린다.

   ```bash
   touch ~/deltadoc-demo.env && chmod 600 ~/deltadoc-demo.env && nano ~/deltadoc-demo.env
   ```

   파일 내용은 `OPENAI_API_KEY=...` 한 줄이다. 예산을 바꾸려면 `DEMO_AI_USD_PER_DAY=8` 같은 줄을 더한다.

GitHub 저장소 **Settings → Secrets and variables → Actions**:

| 종류 | 이름 | 값 |
|---|---|---|
| Secret | `DEPLOY_HOST` | 서버의 공인 IP 또는 DDNS 주소 |
| Secret | `DEPLOY_USER` | 서버 사용자 이름 |
| Secret | `DEPLOY_SSH_KEY` | 배포용 SSH 개인 키 전체 |
| Secret | `DEPLOY_KNOWN_HOSTS` | (권장) `ssh-keyscan -p <포트> <호스트>` 출력. 없으면 배포 때 처음 본 키를 믿는다 |
| Variable | `DEPLOY_SSH_PORT` | (선택) SSH 포트. 기본 22 |
| Variable | `DEMO_PORT` | (선택) 데모를 열 서버 포트. 기본 8080 |
| Variable | `DEMO_BIND` | (선택) 데모를 열 주소. 기본 `0.0.0.0`. Cloudflare Tunnel을 쓰면 `127.0.0.1` |

GHCR 로그인은 배포 작업의 일회용 토큰으로 서버에서 잠깐 하고 끝나면 로그아웃하므로, 서버에 GitHub 토큰을 두지 않습니다.

### 도메인 (https://deltadoc.online)

심사관 주소는 **https://deltadoc.online** 입니다. Cloudflare Tunnel이 서버에서 Cloudflare 쪽으로 연결을 열어 두므로, HTTPS가 붙고 집 공인 IP가 드러나지 않으며 공유기에서 데모 포트를 열 필요가 없습니다. 배포용 SSH 포트포워딩은 그대로 둡니다.

1. **도메인을 Cloudflare에 넣는다.** Cloudflare에서 샀으면 이미 들어가 있다. 다른 곳에서 샀으면 Cloudflare 대시보드에서 도메인을 추가(Free 플랜)하고, 알려 주는 네임서버 두 개를 산 곳의 네임서버 설정에 넣는다. Cloudflare에 Active로 뜰 때까지 기다린다(보통 몇 분~몇 시간).
2. **터널을 만든다.** Cloudflare 대시보드의 Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared, 이름은 `deltadoc-demo`. 설치 안내의 명령에 들어 있는 토큰(`eyJ...`)을 복사한다.
3. **서버에서 `cloudflared` 를 띄운다.** 토큰은 서버의 파일에만 둔다.

   ```bash
   touch ~/cloudflared.env && chmod 600 ~/cloudflared.env && nano ~/cloudflared.env
   ```

   파일 내용은 `TUNNEL_TOKEN=eyJ...` 한 줄이다.

   ```bash
   docker run -d --name cloudflared --restart unless-stopped --network host --env-file ~/cloudflared.env cloudflare/cloudflared:latest tunnel --no-autoupdate run
   ```

4. **주소를 잇는다.** 터널의 Public Hostname에 Domain `deltadoc.online`(Subdomain 비움), Service `HTTP` · `localhost:8080` 을 넣는다. `www` 도 쓰려면 Subdomain `www` 로 하나 더 넣는다.
5. https://deltadoc.online 이 열리고 넣기 화면에 AI 안내가 보이는지 확인한다.
6. **바깥에서 바로 들어오는 길을 닫는다.** GitHub Variable `DEMO_BIND` 를 `127.0.0.1` 로 두고 Deploy demo를 다시 돌린 뒤, 공유기의 8080 포트포워딩을 지운다. `http://<공인 IP>:8080` 이 더는 열리지 않으면 된다.
7. Cloudflare의 SSL/TLS → Edge Certificates에서 **Always Use HTTPS** 를 켠다.


## 기술 스택

| 영역 | 선택 |
|---|---|
| 앱 틀 | Electron 45 + electron-vite |
| 화면 | React + TypeScript + Vite |
| 화면 상태·애니메이션 | Zustand, Motion |
| 보고서 미리보기 | react-markdown |
| 카드 그래프 | ECharts (래퍼 없이 직접) |
| 수치 파일 읽기 | exceljs |
| 문서 읽기 | `kordoc` 4.25.56 |
| 문서 고치기 | kordoc `patchHwpx` (HWPX 먼저. DOCX·엑셀은 그 뒤) |
| 설정·입력 검증 | Zod |
| LLM | Claude API (`@anthropic-ai/sdk`) |
| 테스트 | Vitest |
| 설치 파일 | electron-builder (Windows) |

## 문서

- [기획서 v0.2](docs/planning/기획서-v0.2.md): 현재 기획 (보고서 문장 구성, 패턴과 해석, 사용자 선택, 커서 화면, 분기 단위)
- [기획서 v0.1](docs/planning/기획서-v0.1.md): 이전 기획 (월간 자동 갱신)
- [작업 규칙](docs/CONVENTIONS.md): 이슈·브랜치·커밋·PR 규칙, 코드 구조, 테스트 규칙

## 아직 정하지 않은 것

- 해커톤 마감일과 제출물 (기획서 13절)
- 심사 때 API 키를 어떻게 할지. 저장된 응답으로 도는 데모 모드가 필요할 수 있습니다.
- 원인·전망을 자료에서 후보로 내는 방식(기획서 D14 변경)에 팀이 동의하는지.
- 실제 사용할 보고서 양식. 있으면 그 구조로 합성 데이터를 다시 만듭니다.
