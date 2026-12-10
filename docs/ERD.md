# 등대 — ERD

작성일: 2026-10-03 · 갱신: 2026-12-09 · 상태: 공용 DB에 들어간 스키마와 같다 (마지막 마이그레이션 `20261124120000_reporter_key`). 2026-12-09에 더한 `walk_call_usage`(`20261209120000_walk_call_usage`)는 merge·배포 뒤 공용 DB에 넣는다. 초안 v0.1은 2026-10-11 팀 리뷰를 거쳐 확정했다 (PR #6)
기준: [REQUIREMENTS](REQUIREMENTS.md), [API 명세](API.md), [데이터 검증 결과](../data/validation/README.md)

DB는 PostgreSQL + PostGIS (Supabase), 스키마 관리는 Prisma 마이그레이션.

## 한눈에 보기

```mermaid
erDiagram
    facility_types ||--o{ data_sources : "종류"
    facility_types ||--o{ facilities : "종류"
    data_sources ||--o{ facilities : "적재"
    users |o--o{ reports : "작성"
    users ||--o{ favorite_places : "저장"
    users ||--o{ favorite_routes : "저장"

    facility_types {
        text code PK "street_light, cctv ..."
        text name "가로등, CCTV ..."
        float weight "안전점수 가중치"
    }
    data_sources {
        int id PK
        text facility_type FK
        text title "공공데이터 이름"
        text source_url
        date base_date "수집일"
        int raw_count "원본 건수"
        int loaded_count "적재 건수"
        text note "정제 기준"
        timestamptz imported_at
    }
    facilities {
        int id PK
        text type FK
        int data_source_id FK
        text source_key "원본 관리번호"
        text name "설치 위치명"
        text address
        text district "구"
        geography location "Point 4326, GIST"
        text coord_source "original, geocoded, corrected"
        jsonb attributes "종류별 원본 속성"
        timestamptz created_at
    }
    route_cache {
        int id PK
        text cache_key UK "요청 해시"
        text provider "kakao, tmap"
        text route_mode
        jsonb waypoints "경유지"
        jsonb response "경로 API 응답"
        int distance_m
        int duration_s
        timestamptz created_at
        timestamptz expires_at
    }
    walk_call_usage {
        text requester_key PK "HMAC(날짜, IP)"
        date day PK "한국 날짜"
        int calls
    }
    sun_times {
        date date PK
        text region PK "대전"
        timestamptz sunrise
        timestamptz sunset
        timestamptz fetched_at
    }
    users {
        int id PK
        text provider "kakao, naver, google"
        text provider_id "소셜 계정 ID"
        text nickname
        text email "받지 않아 null"
        timestamptz created_at
        uuid report_key "익명 제보자 키, 무작위"
    }
    favorite_places {
        int id PK
        int user_id FK
        text place_key "HMAC, user_id와 UNIQUE"
        bytea payload "암호화한 장소"
        timestamptz created_at
    }
    favorite_routes {
        int id PK
        int user_id FK
        text route_key "HMAC, user_id와 UNIQUE"
        bytea payload "암호화한 출발·도착"
        timestamptz created_at
    }
    reports {
        int id PK
        int user_id FK
        uuid reporter_key "작성자 report_key, 탈퇴해도 남음"
        geography location "Point 4326, GIST"
        text type
        text description "200자까지"
        timestamptz created_at
    }
```

| 구분 | 테이블 | 요구사항 | 쓰는 API |
|---|---|---|---|
| Must | `facility_types` | FR-006 | `POST /routes/search` |
| Must | `data_sources` | (적재 이력) | — |
| Must | `facilities` | FR-002·006 | `GET /facilities`, `POST /routes/search` |
| Must | `route_cache` | FR-004·006·007 | `POST /routes/search` |
| 운영 | `walk_call_usage` | FR-004·006 (카카오 한도 보호) | `POST /routes/search` (2026-12-09) |
| Must | `sun_times` | FR-005 | `GET /daylight` |
| Could | `users` | FR-011 | `/auth/kakao`, `/auth/me` (2026-11-13 생성) |
| Could | `favorite_places`·`favorite_routes` | FR-012, NFR-004 | `/favorites` (2026-11-22) |
| Could | `reports` | FR-009·010 | `POST /reports` (2026-11-23 생성), `POST /routes/search` (점수 감점, FR-010 — 2026-11-24) |

`GET /places`는 카카오 로컬 API 결과를 그대로 돌려주므로 테이블이 없다.

## 테이블

공통: 테이블·컬럼 이름은 snake_case (Prisma 모델은 PascalCase + `@@map`/`@map`). ID는 `integer` — Prisma의 `BigInt`는 JS `BigInt`라 그대로 JSON 응답에 못 넣는다. 시각은 `timestamptz`.

### `facility_types` — 시설 종류와 안전점수 가중치

가중치를 코드가 아니라 테이블에 둔다. 처음 점수 규칙의 숫자가 모두 초안이라 실제 경로를 보며 값을 바꿀 때 서버 코드를 다시 배포하지 않아도 되게 했다. 설문 값도 값만 바꾸는 마이그레이션으로 넣었다 (2026-11-22 PR #87).

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `code` | text | PK | 아래 값. `/api/facilities` 응답의 `type`과 같다 (응답에는 지도에 표시하는 `cctv`·`emergency_bell`·`police`만, FR-002) |
| `name` | text | NOT NULL | 화면 표시 이름 |
| `weight` | double precision | NOT NULL | 안전점수 가중치. 가로등·보안등을 1로 맞춘 배수 (설문 AHP 비율이라 소수). 가로등·보안등은 개당, CCTV·안심벨·지구대는 곳당 (같은 종류·같은 좌표는 한 곳, 2026-11-04) |

| code | name | weight (설문, 11/21 응답 21명) | 그 전 (REQUIREMENTS 초안 + MVP 임시값) |
|---|---|---|---|
| `street_light` | 가로등 | 1 | 1 |
| `security_light` | 보안등 | 1 (설문에서 가로등과 한 문항) | 1 |
| `cctv` | CCTV | 0.99 | 3 |
| `emergency_bell` | 안심벨(비상벨) | 0.75 | 5 |
| `police` | 지구대·파출소 | 3.77 | 10 |

보안등·지구대는 REQUIREMENTS 점수 표에 없어서 9주차 MVP용 임시값을 넣었다 (2026-10-21 상협). 지구대는 처음 5(안심벨과 같게)로 잡았다가 승민 제안으로 10 (PR #21). 200쌍 실험(2026-10-31, PR #49)에서는 가중치 숫자보다 가로등·보안등을 구간당 몇 개까지 셀지(상한)가 고르는 길을 바꿨다. 2026-11-19에 상한은 가로등·보안등 합쳐 구간당 5개, 가중치는 구글폼 설문의 AHP 쌍대비교로 구한 시설별 비율로 정했다 (PR #84, ROADMAP "결정된 것"). 비율을 넣으려고 `weight`를 정수에서 실수로 바꾸고(마이그레이션 `20261121150000_facility_weight_float`) 가로등·보안등을 1로 맞춘 배수를 넣는다(`20261122010000_facility_weight_survey`). 계산은 `scripts/survey-weights.py`다. 처음에는 응답이 쌓이면 14주차까지 새 마이그레이션으로 다시 넣기로 했다. 설문을 2026-12-01 응답 21명 그대로 마감해 이 값이 시연 버전 가중치다 (ROADMAP "결정된 것" 시설 가중치). 가로등·보안등 상한은 테이블이 아니라 점수 쿼리에 있다 (`LIGHT_CAP_PER_SEGMENT`).

제보 감점(최근 30일, 구간 30m 안 3건 이상이면 원점수에서 −5 한 번, 0보다 작아지면 0 — 2026-11-24 정함, PR #93)은 시설이 아니라 `reports`에서 계산한다.

제보 감점은 시설 점수 쿼리와 따로 센다 (`reportedSegmentQuery`, 2026-11-24). 구간 선에서 30m 안, `created_at`이 최근 30일인 제보를 `reporter_key`로 사람 수를 세어 3명 이상인 구간만 고르고 서버가 그 구간 원점수에서 5를 뺀다(0 아래면 0). 분석 스크립트가 시설 점수만 다시 셀 수 있게 쿼리를 나눴다 — 제보는 날마다 바뀌는 사용자 데이터라 200쌍 실험에 섞으면 다시 돌릴 때마다 결과가 달라진다.

24시 시설(편의점·심야 약국, 초안의 `store_24h`)은 2026-10-10 제외했다 (REQUIREMENTS FR-002 참고). 나중에 다시 넣게 되면 이 표에 행 하나만 추가하면 된다.

### `data_sources` — 원본 데이터 출처·적재 이력

적재할 때마다 한 행. `data/README.md`의 "원본 건수·적재 건수 기록" 규칙을 DB에도 남긴다. 다시 적재하면 새 행이 생기고 이전 행은 이력으로 남는다. 적재 스크립트(`data/load_facilities.py`, PR #40)의 `--commit`은 빈 테이블에만 넣는다. 정제 기준(2026-11-23)대로 다시 넣는 `--commit --replace`는 `facilities`만 지우고 새 `data_sources` 행을 더하며 새 행 `note`에 정제 때 뺀 기준을 적는다 (2026-11-25 PR #103, 근영). 공용 DB에는 2026-11-30 근영이 넣었다 (74,842건). 안전점수는 요청마다 DB로 다시 세서 `route_cache`는 비우지 않아도 된다.

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | |
| `facility_type` | text | FK → `facility_types.code` | |
| `title` | text | NOT NULL | 예: 대전광역시 방범용 CCTV |
| `source_url` | text | | 공공데이터포털 주소 |
| `base_date` | date | | 원본 수집일 (지금 5종 모두 2026-09-30). 원본의 기준일은 행마다 다르거나(안심벨 `DAT_CRTR_YMD`·보안등 `REFERENCEDATE`) 없어서(CCTV·가로등·지구대) 한 값으로 정할 수 없다 (2026-10-27, PR #40) |
| `raw_count` | integer | NOT NULL | 원본 건수 (totalCount) |
| `loaded_count` | integer | NOT NULL | 정제 후 적재 건수 |
| `note` | text | | 적용한 정제 기준 요약 (예: "대전 밖 좌표 1행 제외") |
| `imported_at` | timestamptz | NOT NULL, 기본 now() | |

### `facilities` — 안전시설 (가로등·보안등·CCTV·비상벨·지구대)

종류 5개를 한 테이블에 둔다. 안전점수는 "구간 반경 30m 안의 시설을 종류별로 세기"라 테이블 하나·공간 인덱스 하나로 한 번에 조회한다. 약 7만 5천 행.

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | |
| `type` | text | FK → `facility_types.code`, NOT NULL | |
| `data_source_id` | integer | FK → `data_sources.id`, NOT NULL | 어느 적재분인지 |
| `source_key` | text | | 원본 식별값: 비상벨 `MNG_NO`, CCTV `manageNo`, 가로등 `관리번호`, 지구대·파출소 `관서명`(원본 `연번`은 전국 목록 순번이라 경찰청이 목록을 갱신하면 바뀔 수 있어서, PR #13). 보안등은 고유 ID가 없어 null. CCTV `manageNo`도 중복이 있어 UNIQUE를 걸지 않는다 |
| `name` | text | | 설치 위치명 (비상벨 `INSTL_PSTN`, 보안등 `LMP_LC_NM` 등) |
| `address` | text | | 도로명 우선, 없으면 지번 |
| `district` | text | CHECK (5개 구) | 동구·중구·서구·유성구·대덕구 |
| `location` | geography(Point, 4326) | NOT NULL, GIST 인덱스 | 위치 |
| `coord_source` | text | NOT NULL, 기본 `original` | `original` 원본 좌표 / `geocoded` 주소로 다시 구한 좌표 / `corrected` 규칙으로 고친 좌표 |
| `attributes` | jsonb | 기본 `{}` | 종류별 원본 속성 (아래) |
| `created_at` | timestamptz | 기본 now() | |

인덱스: `location` GIST, `type` B-tree.

`attributes`에 넣는 것 (원본 컬럼 → 키. 정제 기준을 정하기 전에 설계해서 원본 값을 남겼다)

| 종류 | 키 | 쓰임 |
|---|---|---|
| 비상벨 | `place_type`(`INSTL_PLC_TYPE`, 화장실 62%), `last_check`(`LAST_CHCK_RSLT_SE`), `installed_year`, `police_link`(`POLC_LINK_EN`) | 화장실·점검 불량 포함 여부를 조회 때 거를 수 있음 |
| CCTV | `cctv_type`(`cctvTy`), `manager`(`mgcNm`) | |
| 보안등 | `lamp_count`(`INSTALLATION_CO`), `install_type`(`INSTALLATION_TYPE`) | |
| 가로등 | `fixture_count`(`등기구수량`) | 98%가 0이라 지금은 점수에 못 씀 |
| 지구대·파출소 | `kind`(지구대/파출소), `police_station` | |

정제 기준을 정하기 전에 이 구조로 열어 둔 항목 (2026-11-23 정함, ROADMAP "결정된 것" 정제 기준)

- CCTV·안심벨 같은 좌표 여러 대(CCTV 461곳): 원본 행을 그대로 한 행씩 넣어 대수·지점 어느 쪽으로도 셀 수 있게 했다. 2026-11-04 지점으로 세기로 정해서 행은 그대로 두고 점수 쿼리와 `/facilities`가 종류별로 좌표가 완전히 같은 행(`ST_AsBinary`)을 한 곳으로 센다 (API.md 3·4장)
- 화장실 비상벨·점검 불량 비상벨: `attributes`로 조회 때 거르거나, 적재 때 빼고 `data_sources.note`에 기록. 2026-11-23 화장실 비상벨은 넣고 점검 불량 3건은 빼기로 했다(주소와 300m 넘게 어긋난 CCTV·보안등 행도 뺀다. 지도에서 확인한 안심벨 10행은 남긴다 — 11/24). 2026-11-30 이 기준대로 다시 적재했다
- 4자리 비상벨·서구 CCTV 경도 밀림·대전 밖 좌표: PR #13·#25 정제에서 고쳐 `coord_source`에 남겼다 — CCTV `corrected` 95행, 안심벨 `geocoded` 29행·`corrected` 1행, 지구대 `geocoded` 31행 (`data/README.md` "정제")

### `route_cache` — 경로 API 응답 캐시

카카오 도보 경로는 일 1,000건 무료이고 B안은 검색 1회에 2번(최단·넓은 길 우선) 호출한다 (2026-10-25, 편안한 길은 뺌). A 보강을 하면 경유지 경로 2건을 더해 최대 4번이다 (2026-11-24). 같은 요청은 다시 부르지 않게 경로 API 응답을 저장한다. 서버는 Vercel(서버리스)에 올려서 메모리는 실행 단위마다 따로이고 오래 남지 않는다. 그래서 메모리 대신 DB에 둔다 (배포처는 2026-11-11 확정).

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | |
| `cache_key` | text | UNIQUE | `provider`·`route_mode`·출발·도착·경유지를 정규화한 문자열의 SHA-256. 좌표는 소수점 4자리(약 10m)로 반올림 |
| `provider` | text | NOT NULL | `kakao` (티맵 교체 대비) |
| `route_mode` | text | NOT NULL | 카카오 `BROAD_FIRST`/`SHORTEST`/`ACCESSIBLE` (티맵이면 `searchOption`) |
| `waypoints` | jsonb | 기본 `[]` | 경유지 `{lat, lng}` 목록 — A 보강 경유지 경로 (2026-11-24 PR #101). 최단·넓은 길 우선은 `[]` |
| `response` | jsonb | NOT NULL | 경로 API 원본 응답 (`path.points` 포함) |
| `distance_m` | integer | | |
| `duration_s` | integer | | |
| `created_at` | timestamptz | 기본 now() | |
| `expires_at` | timestamptz | NOT NULL | 만료 시각 (24시간) |

- 안전점수·구간 색상은 저장하지 않고 요청마다 계산한다. 시설 데이터와 가중치가 바뀌면 저장해 둔 점수가 틀려지기 때문
- 출발·도착은 집 주소일 수 있는 위치정보다. 키는 해시로만 두고 사용자와 연결하지 않으며 만료된 행은 지운다 (NFR-004)
- 구현 (2026-10-25, `apps/api/src/walk/`): 반올림한 좌표를 카카오 호출에도 그대로 써서 저장한 응답과 키가 늘 맞는다. `status`가 `OK`인 응답만 저장하고(경로를 못 찾은 응답은 저장하지 않음) 새 응답을 저장할 때 만료된 행을 같이 지운다. DB가 없거나 안 되면 캐시 없이 카카오를 부른다

### `walk_call_usage` — 요청자별 하루 도보 호출 수

경로 검색(`POST /routes/search`)은 로그인 없이 쓴다. 그래서 한 요청자가 좌표를 바꿔 가며 검색하면 캐시에 없는 요청마다 카카오를 불러 하루 무료 한도 1,000건을 혼자 다 쓸 수 있다. 서버는 캐시에 없어 카카오를 부르기 직전에 요청자(IP)마다 한국 날짜 하루 300건까지 센다 (2026-12-09, API.md 3장). Vercel 함수는 실행 단위마다 메모리가 따로라서 `route_cache`처럼 DB에 둔다.

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `requester_key` | text | PK | HMAC-SHA256(`한국 날짜\|요청자 IP`) hex. IPv6는 앞 64비트로 묶는다. 키는 `FAVORITES_KEY`에서 HKDF로 뽑아 DB에 없다 |
| `day` | date | PK | 한국 날짜 |
| `calls` | integer | 기본 0 | 그날 카카오를 부른 수. 300에서 멈춘다 |

- IP는 저장하지 않는다. 날짜를 키에 같이 넣어 같은 IP도 날마다 키가 달라서 날짜끼리 이어 볼 수 없다
- 구현 (`apps/api/src/walk/walk-call-limit.service.ts`): `INSERT … ON CONFLICT DO UPDATE SET calls = calls + 1 WHERE calls < 300` 한 문장으로 센다. 영향 행이 0이면 그 요청자는 오늘 300건을 다 쓴 것이라 429 `RATE_LIMITED`로 답한다. 동시에 와도 DB가 행을 잠가 300을 넘지 않는다
- 서버 인스턴스마다 한국 날짜가 바뀐 뒤 처음 셀 때 지난 날짜 행을 지워 하루치만 남는다
- DB가 없거나 이 테이블이 없거나 쿼리가 실패하면 세지 않고 통과시킨다. 그래서 공용 DB에 넣는 것이 merge 전이든 뒤든 검색이 막히지 않는다

### `sun_times` — 일출·일몰 캐시 (FR-005)

한국천문연구원 출몰시각 API를 서버에서 하루 1회 부르고 저장한다. 날짜별 계산값이라 1년치를 미리 넣어 둘 수도 있다 (노션 3.2).

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `date` | date | PK | |
| `region` | text | PK, 기본 `대전` | 지역명. 천문연 API 요청 파라미터 `location`에 넣는 값 (다른 테이블의 `location`은 좌표라 이름을 나눔). 지금은 대전 한 지점(시청 부근) |
| `sunrise` | timestamptz | NOT NULL | |
| `sunset` | timestamptz | NOT NULL | 야간 판별 기준 |
| `fetched_at` | timestamptz | 기본 now() | |

API 응답의 시각 값은 끝에 공백이 있고 `HHMM`·`HHMMSS`가 섞여 있어 저장 전에 정리한다. 쓰는 값인 `sunrise`·`sunset`은 `"0646  "`(HHMM + 공백)이고 `HHMMSS`는 남중 시각(`suntransit`) 등 쓰지 않는 값이다 (2026-10-25 확인). 서버는 그 날 한국 시각(`timestamptz`)으로 바꿔 넣는다. 한 번 넣은 행은 지우지 않는다 (날짜별 계산값이라 개인정보가 없음).

### `users` — 회원 (Could, FR-011)

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | API `User.id`, 로그인 토큰의 `sub` |
| `provider` | text | NOT NULL | `kakao`·`naver`·`google` (`shared/types.ts`의 `SocialProvider`). 네이버·구글은 2026-11-18 PR #77로 더했고 테이블은 그대로 썼다 |
| `provider_id` | text | NOT NULL, (`provider`, `provider_id`) UNIQUE | 소셜 계정 ID (카카오 회원번호, 네이버 `response.id`, 구글 `sub`). 카카오 회원번호는 Long이라 JS 숫자로 다루면 끝자리가 틀어질 수 있어 문자열로 둔다 |
| `nickname` | text | NOT NULL | 로그인할 때마다 그 서비스의 닉네임(카카오 닉네임, 네이버 별명, 구글 이름)으로 고친다. 비면 "등대 회원" |
| `email` | text | NULL 허용 | 이메일은 받지 않아 늘 null (API `User.email`) — 카카오는 비즈 앱 전용이고 네이버·구글은 동의항목·범위에서 뺐다. 받게 되면 서비스마다 같은 이메일이 올 수 있어 UNIQUE를 두지 않는다 |
| `created_at` | timestamptz | 기본 now() | |
| `report_key` | uuid | NOT NULL, 기본 `gen_random_uuid()` | 익명 제보자 키 (FR-010, 2026-11-24). 제보를 저장할 때 `reports.reporter_key`로 복사된다. 회원 id에서 계산한 값이 아니라 무작위라, 회원 행이 지워지면 키로 누구였는지 알 수 없다. API 응답에는 넣지 않는다 |

- 2026-11-13 마이그레이션 `add_users`로 만들었다. 다른 테이블처럼 RLS를 켰다 (정책 없음)
- 사람은 (`provider`, `provider_id`)로 구분한다. 같은 사람이 카카오와 구글로 각각 로그인하면 회원이 둘이다. 한 사람으로 묶어야 하면 `user_identities`(provider, provider_id)로 나누는 마이그레이션을 한다
- 소셜 로그인만 있어 `password_hash`는 두지 않았고 `provider` 기본값 `email`도 없앴다 (초안에는 있었음). 이메일 가입을 만들게 되면 그때 더한다

### `favorite_places`·`favorite_routes` — 즐겨찾기 (Could, FR-012)

회원이 저장한 장소와 경로(출발지·도착지). 장소 정보는 서버가 암호화해서 넣어 DB만 봐서는 위치를 알 수 없다 (NFR-004, API.md 5-1장).

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | API `FavoritePlace.id`·`FavoriteRoute.id` (지울 때 쓰는 번호) |
| `user_id` | integer | FK → `users.id` ON DELETE CASCADE | 탈퇴하면 같이 지운다 |
| `place_key` / `route_key` | text | NOT NULL, (`user_id`, 키) UNIQUE | 같은 곳을 두 번 저장하지 않게 하는 키. HMAC-SHA256(`회원id:장소ID`)의 hex — 장소 ID에도 주소(`address:…`)·좌표(`map:…`)가 들어 있어 그대로 두지 않는다. 경로는 `출발ID 또는 here>도착ID` |
| `payload` | bytea | NOT NULL | AES-256-GCM 암호문. 키 버전(1바이트) + IV(12) + 인증 태그(16) + 암호문. 평문은 장소면 `Place` JSON, 경로면 `{ name, origin: Place \| null, destination: Place }` (origin null = "현재 위치") |
| `created_at` | timestamptz | 기본 now() | 목록 순서 (오래된 것 먼저) |

- 2026-11-22 마이그레이션 `favorites`로 만들었다. 다른 테이블처럼 RLS를 켰다 (정책 없음). 새 테이블만 더해서 배포된 코드에 영향이 없다
- 키는 서버 환경변수 `FAVORITES_KEY` 하나에서 암호화용·HMAC용을 나눠 만든다 (`apps/api/src/favorites/favorite-crypto.ts`). 로컬과 배포 서버가 같은 공용 DB를 써서 **같은 키**여야 한다. 키를 잃으면 저장된 즐겨찾기를 되살릴 수 없고 학기 중에는 바꾸지 않는다
- 경로 모양·안전점수는 저장하지 않는다. 불러올 때 다시 검색한다 (시설 데이터·낮밤에 따라 달라져서)
- 회원당 장소·경로 각 50개까지 (서버에서 센다)

### `reports` — 위험 제보 (Could, FR-009·010)

| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | integer | PK | API `Report.id` |
| `user_id` | integer | FK → `users.id` ON DELETE SET NULL, NULL 허용 | 회원만 제보하지만 탈퇴하면 제보는 남기고 작성자만 지워서 null 허용 (2026-11-23 PR #93) |
| `reporter_key` | uuid | NOT NULL, 트리거가 채움 | 익명 제보자 키 — 작성자의 `users.report_key`. 탈퇴해 `user_id`가 비워져도 남아서 제보 감점의 "서로 다른 회원 3명"을 탈퇴 전과 같게 센다 (A·B가 같은 곳에 올리고 둘 다 탈퇴해도 2명, A 혼자 3번 올리고 탈퇴해도 1명. 2026-11-24 상협) |
| `location` | geography(Point, 4326) | NOT NULL, GIST 인덱스 | 제보 위치. 점수 반영 때 구간 30m 안을 찾아야 해서 즐겨찾기처럼 암호화하지 않는다 |
| `type` | text | NOT NULL, CHECK (`dark`·`no_cctv`·`others`) | `dark` 조명 부족 / `no_cctv` CCTV 없음 / `others` 기타 (`shared/types.ts`의 `ReportType`, 화면 S4 유형과 같음). 우범지역(`suspicious`)은 2026-11-23에 뺐다 (PR #92) |
| `description` | text | CHECK (null이거나 1~200자) | 선택. 서버가 앞뒤 빈칸을 지우고 빈칸뿐이면 null로 넣는다 |
| `created_at` | timestamptz | 기본 now(), 인덱스 | 최근 30일 감점 계산에 쓴다 |

- 사진은 받지 않기로 해서(2026-11-23 PR #93) 초안의 `photo_url`은 만들지 않았다
- 마이그레이션 `20261123160000_reports` (2026-11-23). CHECK 두 개와 RLS(정책 없음)는 SQL에 직접 넣었다. 위치가 `geography`라 Prisma Client로는 쓰지 못하고 `$queryRaw`로 넣는다(`src/reports/reports.service.ts`)
- `reporter_key`는 마이그레이션 `20261124120000_reporter_key` (2026-11-24, merge 전에 공용 DB에 넣음). `BEFORE INSERT` 트리거 `reports_fill_reporter_key`가 작성자의 `report_key`로 채워서 서버 INSERT는 이 열을 넣지 않는다. 작성자가 있으면 다른 값을 넣어도 작성자 키로 바뀌고 작성자가 없는 행(DB에 직접 넣은 행)은 행마다 다른 무작위 키다. `user_id`로 세지 않는 것은 탈퇴한 회원(null)이 빠지거나 한데 묶여 탈퇴만으로 점수가 바뀌어서다

## 안전점수 계산에서 테이블을 쓰는 방식

경로를 약 50m 구간으로 나누고 구간마다 반경 30m 안의 시설을 종류별로 센 뒤 `facility_types.weight`를 곱한다 (REQUIREMENTS 안전점수 규칙). 같은 종류에 좌표가 완전히 같은 행은 한 곳으로 센다 (2026-11-04). 가로등·보안등은 합쳐 구간당 5개까지만 더한다 (2026-11-22 PR #87). 아래는 세는 방식만 보인 것이고 상한까지 넣은 실제 쿼리는 `apps/api/src/routes/safety-score.query.ts`.

```sql
-- 구간 하나 주변 30m 안의 시설을 종류별로 세서 가중치를 곱한다. 같은 종류·같은 좌표는 한 곳
SELECT f.type, count(DISTINCT ST_AsBinary(f.location)) AS n,
       count(DISTINCT ST_AsBinary(f.location)) * t.weight AS score
FROM facilities f
JOIN facility_types t ON t.code = f.type
WHERE ST_DWithin(f.location, ST_GeogFromText($1), 30)   -- $1: 'LINESTRING(경도 위도, ...)'
GROUP BY f.type, t.weight;
```

- 위치를 `geometry`가 아니라 `geography`로 둔 이유: 거리 단위가 m라 `ST_DWithin(..., 30)`을 그대로 쓸 수 있고 `location` 컬럼의 GIST 인덱스가 그대로 쓰인다 (`geometry`에 `::geography`를 붙여 비교하면 인덱스를 못 탄다)
- B안 두 후보 경로의 구간을 모두 한 쿼리로 묶어 보낸다 (API.md 3장. A 보강 경유지 경로는 따로 한 번 더 센다). 적재 뒤 경로 검색 응답은 캐시 0.3초·새 검색 1.1초로 NFR-001(3초) 안이다 (2026-10-27 PC 확인). 배포 주소(Vercel 서울)에서는 9개 경로 새 검색 중앙값 0.77초·같은 요청 중앙값 0.70초 (2026-11-18, API.md 3장). A 보강을 붙인 뒤 보강하는 검색의 같은 요청은 0.84~1.02초 (2026-11-24)

## 결정 사항과의 관계

처음에는 정하지 않은 안건이 ERD에 주는 영향을 적은 표였다. 지금은 모두 정했다.

| 결정 | 이 ERD에서 |
|---|---|
| 안심경로 계산 방식 — B 기본 + A 보강으로 확정 (2026-10-18) | 이 ERD 그대로 쓴다 (A 보강의 경유지는 `route_cache.waypoints`). C안(자체 엔진)은 이번 학기에 하지 않기로 해서(2026-11-25 상협) OSM 보행자 도로망 테이블(노드·링크, 링크별 안전점수)은 그리지 않는다 |
| 서버 배포처 — Vercel로 확정 (2026-11-11) | 영향 없음 (캐시를 DB에 둠) |
| 정제 기준 — 정함 (2026-11-23) | 테이블은 그대로. 뺄 행은 다시 적재할 때 뺐다 (근영, 2026-11-30) |
| 시설 가중치와 가로등·보안등 상한 — 정함 (2026-11-19·21) | 가중치는 `facility_types.weight` 값(실수)만 바꾼다. 구간당 상한은 테이블이 아니라 점수 쿼리에 있다 |
| 제보 로그인 필요 여부, 사진 첨부 — 정함 (2026-11-23, PR #93) | 회원만 제보하지만 탈퇴하면 작성자만 지워 `reports.user_id`는 null 허용(ON DELETE SET NULL). 사진은 받지 않아 `photo_url`은 만들지 않았다 |

## Prisma·PostGIS 메모

- Supabase에서 PostGIS 확장을 켠다 (Database → Extensions → `postgis`)
- 위치 컬럼은 Prisma 스키마에 `Unsupported("geography(Point, 4326)")`로 선언한다. Prisma Client의 일반 쿼리로는 읽고 쓰지 못해 `$queryRaw`·`$executeRaw`로 다룬다 (Prisma 공식 문서: 확장 타입은 `Unsupported` + raw SQL)
- 공간 인덱스는 Prisma 스키마(`@@index([location], type: Gist)`)로 만들고 `district` CHECK처럼 스키마로 못 쓰는 것은 마이그레이션 SQL에 직접 추가한다. 공용 DB라 `prisma migrate dev`(DB 초기화를 물음) 대신 `migrate diff`로 SQL을 뽑아 `migrate deploy`한다 — 방법은 `apps/api/README.md` "마이그레이션" (2026-10-21 첫 마이그레이션)
- Prisma Studio는 확장 타입이 있는 테이블을 읽지 못한다 → 데이터 확인은 DBeaver·QGIS
- 시설 데이터 적재(Python, 근영)는 Prisma를 거치지 않고 DB에 직접 넣는다. **스키마는 Prisma 마이그레이션 한 곳에서만 바꾼다** — Python 쪽에서 테이블을 만들거나 고치지 않는다

## 확인할 것

- [x] 시설 가중치와 가로등·보안등 상한 — MVP용 임시값 보안등 1·지구대 10 (2026-10-21 상협, 지구대는 승민 제안으로 5 → 10, PR #21). 2026-11-19 정함: 가로등·보안등 합쳐 구간당 5개까지, 가중치는 설문 AHP 비율 (PR #84, ROADMAP "결정된 것"). `weight`는 실수로 바꾸고 설문 값을 넣는다 (2026-11-22 PR #87, 11/21 응답 21명)
- [x] `route_cache` 좌표 반올림 자릿수·만료 시간 — 초안대로 소수점 4자리(약 10m)·24시간을 쓴다 (2026-10-25 구현, 2026-11-25 상협 확정)
- [x] 제보 유형: 화면 S4(조명 부족·CCTV 없음·기타)에 맞춰 `dark`/`no_cctv`/`others`로 통일 (2026-10-10 승민 리뷰, 기타는 승민 의견대로 `others`. `shared/types.ts`·API 명세 함께 수정). 우범지역(`suspicious`)은 2026-11-23에 뺐다 — 기준이 애매하고 범죄다발구역 데이터가 없어서 (상협·승민)
- [x] 24시 시설 범위: 편의점·심야 약국 모두 제외하고 `store_24h` 행 삭제 (2026-10-10 승민 제안·상협 동의, PR #6)
