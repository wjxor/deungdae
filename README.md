# 등대 (Deungdae)

**밤에는 가장 짧은 길 대신 가로등·CCTV·안심벨이 많은 길을 알려 주는 대전 도보 지도 웹앱**

<!-- 화면 캡처 자리: 경로 비교 화면(S3) 한 장. 시연 영상에서 뽑아 docs/images/ 등에 넣고 이 줄을 이미지로 바꾼다 -->

- **써 보기**: https://deungdae-map.vercel.app (휴대폰 화면에 맞춰 만들었고 홈 화면에 설치할 수 있다)
- **기간**: 2026년 9월~12월 · 우송대학교 AI창의융합캡스톤디자인 3인 팀 프로젝트
- **상태**: 개발을 마치고 배포해 둔 상태

가장 짧은 길이 밤에도 안심하고 걸을 수 있는 길은 아니다. 등대는 공공데이터의 안전시설 위치 74,842건으로 경로 50m마다 주변 시설을 세어 0~100점을 매기고, 밤에는 점수가 더 높은 길을 최단경로와 나란히 보여 준다.

## 주요 기능

- **안심경로 추천**: 최단경로와 안심경로를 한 지도에 그리고 거리·시간·안전점수를 비교한다
- **구간별 안전도**: 약 50m 구간마다 안전(초록)·주의(노랑)·위험(빨강)으로 칠한다
- **낮/밤 자동 전환**: 그날의 일출·일몰 시각으로 추천 경로를 바꾸고, 직접 바꿀 수도 있다
- **이동 중 안내**: 남은 거리와 시간, 경로 이탈과 도착을 알려 준다
- **위험 제보**: 서로 다른 회원 3명 이상이 30일 안에 같은 곳을 제보하면 그 구간의 점수가 내려간다
- **SOS 버튼**: 112 전화와 보호자에게 보낼 위치 문자를 바로 연다 (전화와 전송은 사용자가 한다)
- **로그인과 즐겨찾기**: 카카오·네이버·구글로 로그인해 장소와 경로를 저장한다

## 팀과 역할

| 이름 | 담당 | 한 일 |
|---|---|---|
| **고상협** | 백엔드 · DB | NestJS API 전체, DB 설계와 마이그레이션, 안전점수·안심경로 계산, 200쌍 실험과 가중치 설문 분석, 소셜 로그인(서버와 웹 흐름), 배포와 CI |
| 전승민 | 프론트엔드 | React 화면, 카카오맵 연동, 이동 중 화면, SOS, PWA, 경유지 경로 제안과 실험 |
| 정근영 | 데이터 | 공공데이터 5종 수집·정제·DB 적재 |

점수 기준과 화면 흐름처럼 함께 정할 것은 PR에서 의견을 모아 정했고, 그 과정은 [로드맵](docs/ROADMAP.md)의 "결정된 것"에 남겼다.

## 기술 스택

| 파트 | 스택 |
|---|---|
| 웹 | TypeScript, React 19, Vite, PWA, 카카오맵 JavaScript SDK |
| 서버 | TypeScript, NestJS 12, Prisma 7, Node.js 22 |
| DB | PostgreSQL + PostGIS (Supabase) |
| 데이터 처리 | Python 3.12+ (pandas) |
| 테스트 · 배포 | Vitest, GitHub Actions, Vercel |

```mermaid
flowchart LR
    web["웹 (React PWA)"] --> api["API 서버 (NestJS)"]
    api --> db[("PostgreSQL + PostGIS")]
    api --> kakao["카카오 도보 경로 · 장소 검색"]
    api --> kasi["천문연 일출 · 일몰"]
    raw["공공데이터 5종"] --> py["Python 수집 · 정제"] --> db
```

## 안심경로를 고르는 방법

1. 카카오 도보 API로 **최단경로**와 **넓은 길 우선 경로**를 받는다.
2. 경로를 약 50m 구간으로 나누고, PostGIS로 구간 30m 안의 가로등·보안등·CCTV·안심벨·지구대를 센다.
3. 시설별 가중치를 곱해 구간마다 0~100점을 매기고, 거리로 가중 평균해 경로 점수를 구한다.
4. 두 경로가 거의 같거나 둘 다 70점 미만이면, 근처에 안전시설이 몰린 곳을 지나는 경로를 최대 2개 더 받아 함께 비교한다.
5. 최단경로보다 **5점 이상 높고 30% 넘게 돌아가지 않는 길**만 안심경로로 추천한다. 없으면 최단경로를 그대로 안내한다.

가중치는 설문 응답 21명의 쌍대비교(AHP)로 정했다. 가로등·보안등을 1로 두면 CCTV 0.99, 안심벨 0.75, 지구대 3.77이다.

## 결과

| 항목 | 결과 |
|---|---|
| 귀갓길 200쌍 실험 | 최단·넓은 길 두 후보만으로 31쌍(15.5% ± 5%p)에서 최단경로와 다른 안심경로를 추천. 경유지 경로까지 더하면 37쌍(18.5%) |
| 새 경로 검색 응답 시간 | 배포 주소에서 9개 경로 중앙값 0.77초, 최대 2.51초 (목표 3초). 경유지 경로를 붙이기 전인 2026-11-18에 잰 값 |
| 경유지 경로를 더한 검색 | 배포 주소에서 같은 경로를 다시 찾을 때 0.84~1.02초 (2026-11-24) |
| 시설 데이터 | 대전 5개 구 74,842건 |

**한계**: 안전점수는 주변 시설이 얼마나 많은지를 나타내며 실제 범죄 위험을 잰 값이 아니다. 가중치도 21명이 느끼는 안심 정도를 반영한 값이다. 실험 방법과 한계는 [안전점수 실험](docs/safety-score-experiment.md)과 [경유지 실험](docs/waypoint-experiment.md)에 적었다.

## 백엔드에서 푼 문제 (고상협)

- **긴 경로에서 8초 걸리던 시설 조회를 1초 안으로 줄였다.** 경로 선 하나를 통째로 넘기면 공간 인덱스가 경로 전체를 감싸는 사각형을 훑었다. 50m 구간으로 나눠 넘기니 14.7km 경로의 응답이 약 8초에서 0.9초가 됐다(로컬 서버).
- **카카오 하루 1,000건 한도 안에서 돌아가게 했다.** 같은 경로는 24시간 캐시하고, 동시에 온 같은 요청은 호출 하나를 함께 기다린다. 한 사람이 한도를 다 쓰지 못하게 요청자마다 하루 300건까지만 부르며, IP는 저장하지 않고 HMAC 값으로만 센다.
- **기준값을 실험으로 확인했다.** 10쌍에서 시작해 60쌍, 200쌍으로 늘렸다. CCTV·안심벨·지구대의 가중치를 두 배 가까이 올려도 3쌍만 바뀌었고, 결과를 크게 바꾸는 것은 가로등·보안등을 몇 개까지 세느냐였다. 이 결과를 보고 팀에서 구간당 5개 상한을 정했다.
- **위치 정보를 암호화해 저장했다.** 즐겨찾기의 이름·주소·좌표는 AES-256-GCM으로 암호화한다. 제보는 탈퇴해도 남지만 작성자 정보는 지우고, 무작위 키로 사람 수만 센다.

## 실행 방법

Node.js 22.13 이상(23 미만)이 필요하다. 서버와 웹은 터미널을 따로 열어 저장소 루트에서 실행한다.

```bash
cp .env.example .env                       # 키와 DB 주소를 채운다

cd apps/api && npm ci && npm run start:dev # 서버: http://localhost:3000/api
cd apps/web && npm ci && npm run dev       # 웹:   http://localhost:5173 (다른 터미널)
```

지도와 경로 검색에는 카카오 JavaScript 키와 REST 키, 시설 데이터를 넣은 PostgreSQL(PostGIS)이 필요하고, 낮/밤 자동 전환에는 공공데이터포털의 출몰시각 키가 필요하다. 서버 테스트는 DB와 외부 API를 가짜로 바꿔 돌기 때문에 키 없이 실행할 수 있다.

```bash
cd apps/api && npm ci && npm test && npm run test:e2e
```

자세한 설정은 [서버](apps/api/README.md), [웹](apps/web/README.md), [데이터](data/README.md) 문서에 있다.

## 폴더와 문서

```
.
├── apps/
│   ├── web/           # React + Vite
│   └── api/           # NestJS + Prisma
├── shared/types.ts    # 웹과 서버가 같이 쓰는 API 타입
├── data/              # 공공데이터 수집·정제·적재·좌표 검증 (Python)
├── scripts/           # 안전점수·경유지 실험, 설문 가중치 계산
├── docs/              # 설계 문서와 실험 기록
└── .github/workflows/ # CI, DB 깨우기
```

- **설계**: [요구사항](docs/REQUIREMENTS.md) · [API 명세](docs/API.md) · [ERD](docs/ERD.md) · [외부 API](docs/EXTERNAL_APIS.md)
- **실험**: [카카오 경로 비교](docs/route-mode-experiment.md) · [안전점수](docs/safety-score-experiment.md) · [경유지](docs/waypoint-experiment.md)
- **진행 기록**: [로드맵과 결정 이유](docs/ROADMAP.md) · [주차별 기록](docs/HISTORY.md)

## 운영과 협업

`main`에는 PR로만 합치고, PR마다 CI가 웹과 서버의 빌드·린트와 서버 테스트를 돌린다. `main`에 합치면 Vercel에 자동으로 배포된다.

<details>
<summary>배포 설정</summary>

웹·서버 모두 Vercel(상협 계정, Hobby 무료)에 이 저장소를 연결해 두었다 (2026-11-11, ROADMAP "결정된 것"). `main`에 merge하면 자동으로 다시 배포된다.

| 프로젝트 | 주소 | Root Directory | Preset | 환경변수 |
|---|---|---|---|---|
| 서버 `deungdae-api` | https://deungdae-api.vercel.app/api | `apps/api` | NestJS (함수 지역 서울 `icn1`) | `DATABASE_URL`·`KAKAO_REST_API_KEY`·`KASI_API_KEY`·`CORS_ORIGINS`, 로그인 `JWT_SECRET`·`KAKAO_CLIENT_SECRET`·`KAKAO_ADMIN_KEY`·`NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`·`GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET`, 즐겨찾기 암호화·요청자 하루 한도 `FAVORITES_KEY` |
| 웹 `deungdae-map` | https://deungdae-map.vercel.app | `apps/web` | Vite | `VITE_KAKAO_JS_KEY`·`VITE_API_BASE_URL`·`VITE_NAVER_CLIENT_ID`·`VITE_GOOGLE_CLIENT_ID` |

- 환경변수 값은 Vercel 프로젝트 설정에만 넣고 저장소에는 두지 않는다. `CORS_ORIGINS`에는 배포한 웹 주소를 넣는다 (쉼표로 여러 개)
- PR마다 Vercel이 미리보기를 배포한다 (PR 아래 체크 "Vercel – deungdae-api"·"Vercel – deungdae-map"). PR 댓글은 2026-11-15에 껐다. 미리보기는 Vercel 로그인이 필요해서 지금은 상협 계정으로만 열린다
- Node 버전은 `package.json`의 `engines`(`^22.13.0`)를 따른다. Vercel 프로젝트 설정보다 이 값이 우선한다
- 웹 주소는 카카오 JavaScript SDK 도메인(`docs/EXTERNAL_APIS.md`)과 서버 `CORS_ORIGINS`에 등록돼 있다. 웹 PR 미리보기 주소와 처음 만들 때 붙은 `deungdae-umber.vercel.app`은 등록하지 않아서 지도·검색이 안 된다. 화면은 실제 주소나 로컬에서 확인한다

</details>

<details>
<summary>협업 규칙</summary>

- `main` 직접 push 금지. 기능 브랜치에서 작업하고 PR로 합친다 (1명 이상 확인 후 merge)
  - GitHub 룰셋 "main 보호"로 적용 (2026-09-26): 강제 push·`main` 삭제 금지, PR 필수 + 승인 1명
  - 예외: 저장소 관리자(상협)는 **PR에서만** 승인 없이 merge할 수 있고 직접 push는 못 한다. 바꿀 때는 저장소 Settings → Rules → Rulesets
- 브랜치 이름: `feat/FR-004-shortest-route`, `fix/...`, `docs/...`. 3명 팀이라 `develop` 브랜치는 두지 않는다
- merge는 **squash만** 허용하고, squash 커밋 제목은 PR 제목이다 (2026-10-22 상협, 저장소 Settings → General → Pull Requests). PR 하나가 `main`의 커밋 하나가 된다
  - 기본값은 커밋이 1개인 PR이면 그 커밋 메시지를 제목으로 써서 #12가 `Update .gitignore`로 들어갔고, #25는 이 설정 전이라 merge commit으로 들어가 브랜치 커밋(`Add files via upload`)이 그대로 남았다
- 머지된 PR의 브랜치는 GitHub가 자동으로 삭제한다 (저장소 설정 "Automatically delete head branches")
- PR마다 GitHub Actions `CI`(`.github/workflows/ci.yml`)가 웹 build·lint, 서버 build·lint·test·test:e2e를 Node 22로 돌린다. `main`에 merge된 뒤에도 한 번 더 돈다. 서버 테스트는 DB와 카카오·천문연 호출을 가짜로 바꿔 돌아서 비밀값이 필요 없다
- 매일 09:17(한국 시간)에 GitHub Actions `DB 깨우기`(`.github/workflows/keep-alive.yml`)가 배포 서버의 `/api/health`와 `/api/facilities`를 부른다. 공용 DB(Supabase 무료 플랜)는 7일 동안 사용이 적으면 일시 정지된다 (2026-12-11). 공개 저장소는 60일 동안 활동이 없으면 GitHub가 예약 실행을 꺼서 그때는 Actions 탭에서 다시 켠다. 작업이 실패하면 Supabase 대시보드에서 프로젝트가 정지됐는지 보고 [Resume project]를 누른다
- 커밋 메시지에 요구사항 ID를 붙인다: `FR-004 최단경로 API 구현`. PR 제목이 `main`의 커밋 메시지가 되므로 PR 제목에도 붙인다
- **API 키·DB 접속 정보는 절대 커밋하지 않는다.** `.env`는 `.gitignore`에 들어 있다
- 좌표는 항상 `{ lat, lng }` 객체, 좌표계는 WGS84(EPSG:4326)
- 카카오 REST 키는 서버 환경변수로만. 프론트는 Supabase에 직접 붙지 않고 모든 요청은 NestJS를 거친다

</details>

## 라이선스

[MIT](LICENSE)
