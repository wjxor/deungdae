# 등대 — API 명세

작성일: 2026-09-16 · 갱신: 2026-12-09 · 상태: v0.4 (2026-10-14 확정, PR #9). 그 뒤 로그인·즐겨찾기·제보 엔드포인트와 경로 검색의 제보 감점·A 보강·요청자 하루 한도를 더했다 (7장)
Base URL: `/api` (배포 `https://deungdae-api.vercel.app/api`) · 형식: JSON · 인증: `Authorization: Bearer <accessToken>`

## 공통 규칙

- 좌표는 항상 `{ "lat": number, "lng": number }` 객체. 배열 `[lat, lng]`는 쓰지 않는다 (순서 실수 방지)
- 거리 단위 m, 시간 단위 초, 점수는 0~100 정수
- 날짜·시각은 ISO 8601 문자열 (`2026-09-16T21:30:00+09:00`)
- 성공은 2xx + 본문, 실패는 아래 형식

```json
{ "error": { "code": "ROUTE_NOT_FOUND", "message": "경로를 찾을 수 없습니다" } }
```

| HTTP | code | 상황 |
|---|---|---|
| 400 | INVALID_INPUT | 필수 값 누락, 형식 오류, 출발지와 도착지가 같음 |
| 400 | OUT_OF_AREA | 대상 지역(대전광역시) 밖 좌표 |
| 400 | TOO_FAR | 출발지와 도착지가 도보 경로로 찾기에 너무 멂 (카카오 `TOO_FAR_AWAY`) |
| 400 | BBOX_TOO_LARGE | 시설 조회 범위(`bbox`)가 너무 넓음 |
| 401 | UNAUTHORIZED | 토큰 없음·만료, 카카오가 인가 코드를 거부함 (5장) |
| 404 | ORIGIN_UNREACHABLE | 출발지 근처에 걸을 수 있는 길이 없음 (카카오 `START_LINK_NOT_FOUND`) |
| 404 | DESTINATION_UNREACHABLE | 도착지 근처에 걸을 수 있는 길이 없음 (카카오 `END_LINK_NOT_FOUND`) |
| 404 | ROUTE_NOT_FOUND | 그 밖의 경로 계산 실패 (카카오 `ROUTE_RESULT_NOT_FOUND` 등) |
| 429 | RATE_LIMITED | 한 요청자(IP)가 그날(한국 날짜) 카카오 도보 경로를 300건 넘게 부름. 캐시에 있는 같은 요청은 그대로 응답한다 |
| 502 | EXTERNAL_API_ERROR | 카카오·천문연 API 실패·응답 없음, 시설 조회 중 DB 실패 |
| 503 | QUOTA_EXCEEDED | 카카오 도보 경로 하루 무료 한도(1,000건) 초과. 서버 캐시에 있는 같은 요청은 한도와 상관없이 응답한다 |

- 프론트는 `code`로 분기하고 `message`는 화면에 그대로 보여 줄 수 있는 한국어 문장이다
- 경로를 못 찾은 이유를 코드로 나눈 것은 안내 문구가 달라서다 (v0.4). 예: `OUT_OF_AREA`는 "대전에서만 쓸 수 있어요", `QUOTA_EXCEEDED`는 "오늘은 경로 검색이 많아 잠시 후 다시". B안은 검색 1회에 도보 API를 2번 불러(후보 2개, 2026-10-25) 하루 약 500회가 상한이었고 A 보강을 붙인 뒤로는 2~4번이라(경유지 경로 최대 2건, 2026-11-24) 약 300회다(200쌍 중 68%가 4번). 시연 중에도 날 수 있다

## 공용 타입 (`shared/types.ts`)

프론트·백엔드가 이 파일을 함께 import한다. 명세를 바꾸면 이 파일부터 고친다.

```ts
export type LatLng = { lat: number; lng: number };

export type ErrorCode =
  | "INVALID_INPUT"
  | "OUT_OF_AREA"
  | "TOO_FAR"
  | "BBOX_TOO_LARGE"
  | "UNAUTHORIZED"
  | "ORIGIN_UNREACHABLE"
  | "DESTINATION_UNREACHABLE"
  | "ROUTE_NOT_FOUND"
  | "RATE_LIMITED"
  | "EXTERNAL_API_ERROR"
  | "QUOTA_EXCEEDED";

export type ApiError = {
  error: {
    code: ErrorCode;
    message: string;        // 화면에 그대로 보여 줄 수 있는 한국어 문장
  };
};

export type HealthResponse = { status: "ok"; db: "ok" | "error"; time: string };

export type DaylightResponse = { sunrise: string; sunset: string; isNight: boolean };

export type Mode = "day" | "night";
export type RouteType = "shortest" | "safe";
export type SafetyLevel = "safe" | "caution" | "danger";

export type Segment = {
  path: LatLng[];           // 구간 모양. 첫 점이 구간 시작, 마지막 점이 구간 끝 (앞 구간의 끝 = 다음 구간의 시작)
  distanceM: number;
  safetyScore: number;      // 0~100
  level: SafetyLevel;
};

export type Route = {
  type: RouteType;
  distanceM: number;
  durationS: number;
  safetyScore: number;      // 경로 전체 점수 0~100
  level: SafetyLevel;       // 경로 전체 점수의 등급. 구간 level과 같은 기준 (70 이상 safe, 40~69 caution, 39 이하 danger)
  path: LatLng[];           // 지도에 선 그릴 때 사용
  segments: Segment[];      // 색상 구간
  facilityCounts: FacilityCounts; // 경로 선에서 30m 안 시설 종류별 개수 (같은 좌표는 한 곳). 펼침 "경로 주변 안심시설"용
};

export type RouteSearchRequest = {
  origin: LatLng;
  destination: LatLng;
  mode: Mode;
};

export type RouteSearchResponse = {
  recommended: RouteType;   // day → shortest, night → safe. 항상 routes 안에 있는 type
  routes: Route[];          // 항상 shortest, safe 둘 다 (두 경로가 같아도 둘 다)
  sameRoute: boolean;       // 안심경로가 최단경로와 같은 경로면 true
};

// 지도에 표시하는 시설 (ERD facility_types.code 중 3종). 가로등·보안등은 지도에 띄우지 않아 `/facilities` 응답에 없다 (경로의 `facilityCounts`에는 있다)
export type FacilityType = "cctv" | "emergency_bell" | "police";

// 안전점수에 쓰는 시설 5종 (ERD facility_types.code 전부). 지도에 띄우지 않는 가로등·보안등도 들어간다
export type ScoreFacilityType = "street_light" | "security_light" | FacilityType;

// 경로 근처 시설의 종류별 개수. 0인 종류도 키가 있다. 종류별로 같은 좌표는 한 곳으로 센다 (안전점수와 같은 지점 규칙)
export type FacilityCounts = Record<ScoreFacilityType, number>;

export type Facility = {
  id: number;
  type: FacilityType;
  location: LatLng;
};

export type FacilitiesResponse = { facilities: Facility[] };

export type Place = {
  id: string;               // 목록 key용. 주소로 찾은 결과는 카카오 장소 ID가 없어 서버가 만든 값
  name: string;
  address: string;
  location: LatLng;
};

export type PlacesResponse = { places: Place[] };

export type ReportType = "dark" | "no_cctv" | "others";

export type Report = {
  id: number;
  location: LatLng;
  type: ReportType;
  description: string | null;
  createdAt: string;
};

// 위험 제보 (6장, FR-009). 회원만 쓰고 사진은 받지 않는다 (2026-11-23 PR #93).
// description은 200자까지이고, 빠지거나 null이거나 빈칸뿐이면 null로 저장한다
export type CreateReportRequest = { location: LatLng; type: ReportType; description?: string | null };
export type ReportResponse = { report: Report };

export type SocialProvider = "kakao" | "naver" | "google";

// 카카오는 이메일 동의항목을 받지 않아 email이 null이다 (PR #48, 2026-11-04 · 비즈 앱 전용이라 닉네임만, 2026-11-12)
export type User = { id: number; nickname: string; email: string | null; provider: SocialProvider };

// 카카오 로그인 (5장, FR-011). 웹이 카카오에서 받은 인가 코드와, 그때 쓴 redirectUri를 서버에 넘긴다
export type KakaoLoginRequest = { code: string; redirectUri: string };

// 네이버·구글 로그인과 네이버·구글 회원 탈퇴 (5장, FR-011). 웹이 그 서비스에서 받은 인가 코드와 redirectUri를 넘긴다.
// state는 네이버가 토큰을 바꿀 때 인가 요청과 같은 값을 같이 받아서 넘긴다 (구글은 없어도 된다)
export type SocialLoginRequest = { code: string; redirectUri: string; state?: string };

export type AuthResponse = { user: User; accessToken: string };

export type MeResponse = { user: User };

// 즐겨찾기 (5-1장, FR-012). 회원만 쓰고, 서버는 장소 정보를 암호화해 저장한다 (NFR-004).
// 경로는 출발지·도착지만 저장하고 불러올 때 다시 검색한다 — 점수·경로 모양은 시설 데이터·낮밤에 따라 달라져서
export type FavoritePlace = { id: number; place: Place }; // id는 서버 행 id (place.id는 카카오 장소 ID 등)
export type FavoriteRoute = { id: number; name: string; origin: Place | null; destination: Place }; // origin null = "현재 위치"
export type FavoritesResponse = { places: FavoritePlace[]; routes: FavoriteRoute[] };
export type AddFavoritePlaceRequest = { place: Place };
export type AddFavoriteRouteRequest = { name: string; origin: Place | null; destination: Place };
export type FavoritePlaceResponse = { place: FavoritePlace };
export type FavoriteRouteResponse = { route: FavoriteRoute };
```

## 1. 상태 확인

### GET /api/health
```json
{ "status": "ok", "db": "ok", "time": "2026-09-16T21:30:00+09:00" }
```
2단계 검증용. 이게 뜨면 NestJS + Supabase 연결이 된 것.

## 1-1. 주야간 판별

### GET /api/daylight
서버가 한국천문연구원 출몰시각 API로 받은 **오늘** 대전의 일출·일몰 시각과 지금이 야간인지 돌려준다. 천문연 API는 하루 한 번만 부르고 서버에 캐싱한다 (ERD `sun_times`, 대전 한 지점 기준).

응답 `DaylightResponse`
```json
{ "sunrise": "2026-10-02T06:27:00+09:00", "sunset": "2026-10-02T18:14:00+09:00", "isNight": true }
```

- `isNight`는 서버의 현재 시각이 오늘 일출 전이거나 일몰 후이면 `true`
- 앱을 켜 둔 채로 일몰 시각이 지날 수 있어 `sunrise`·`sunset`도 함께 준다. 프론트는 이 시각을 기기 시각과 비교해 다시 판별할 수 있다
- v0.3의 `lat`·`lng`·`date` 파라미터는 뺐다 (v0.4). 대전 한 지점 기준이라 좌표가 결과를 바꾸지 않고 오늘이 아닌 날짜를 주면 `isNight`의 뜻이 없어서다
- 천문연이 실패하거나 답하지 않으면(5초) 502 `EXTERNAL_API_ERROR`. 프론트는 낮으로 두고 사용자가 직접 바꿀 수 있다 (지금 S1 동작)

프론트는 앱 시작 시 이 값으로 토글 기본값을 정하고 사용자가 토글을 누르면 그 값을 우선한다. 경로 검색 요청의 `mode`는 최종적으로 프론트가 정해서 보낸다 (FR-005).

구현 상태 (2026-10-25, 천문연 응답으로 확인):
- 천문연 지역별 출몰시각(`getAreaRiseSetInfo`)을 `location=대전`, `locdate`=오늘, `_type=json`으로 부른다. 천문연의 대전 기준점은 위도 36.35·경도 127.3833
- "오늘"은 한국 시간 날짜다. 서버가 UTC로 돌아도 한국 자정에 바뀐다
- 응답의 `sunrise`·`sunset`은 `"0646  "`처럼 HHMM 뒤에 공백이 붙는다 (2026년 6·10·12월, 2027년 1·3월 모두 같음). 초가 없어서 응답 시각의 초는 항상 `00`이다
- 날짜·지역 이름이 틀려도 천문연은 HTTP 200·`resultCode` `00`에 결과만 비워서 답한다. 그래서 결과가 없거나 요청과 다른 날짜면 실패(502)로 본다. 키가 틀리면 403, 없으면 401로 오고 이것도 502
- 찾는 순서: 서버 메모리(같은 날이면 같이 씀, 동시 요청도 한 번만 부름) → DB `sun_times`(서버를 다시 켜도 천문연을 부르지 않음) → 천문연(받으면 `sun_times`에 저장). DB가 없거나 안 되면 천문연 값만 쓴다. 실패한 조회는 60초 동안 기억해 그동안 같은 날 요청은 천문연·DB를 부르지 않고 같은 502로 답하고, 60초가 지나면 다음 요청이 다시 부른다 (2026-12-09 — 천문연 장애 동안 요청마다 다시 불러 하루 한도를 쓰지 않게. 서버 인스턴스마다 따로 기억한다)
- 처음 부를 때 약 0.5초, 그 뒤 0.001초. 서버를 다시 켠 뒤 첫 요청(DB에서 읽음)은 0.16초 (2026-10-25)
- `isNight`는 일출 시각 정각부터 `false`, 일몰 시각을 지나면 `true` (프론트 목 데이터와 같은 식)

## 2. 장소 검색

### GET /api/places?q=충남대학교&near=36.36,127.34
서버가 카카오 로컬 API를 호출해 결과를 `Place[]`로 정리해 돌려준다.

- `q` (필수) = 장소명이나 주소 (`충남대학교`, `대전 유성구 대학로 99`). 비어 있으면 400 `INVALID_INPUT`. 위치 권한을 거부한 사용자가 출발지를 주소로 넣는 길이기도 하다 (iOS)
- `near` (선택) = `lat,lng`. 있으면 가까운 곳을 우선한다 (순수 거리순은 아님 — 아래 내부 동작). 형식이 틀리면 400 `INVALID_INPUT`
- 카카오가 실패하거나 답하지 않으면(5초) 502 `EXTERNAL_API_ERROR`
- **대전광역시 안의 장소만** 돌려준다. 대전 밖 장소를 고르면 경로 검색이 `OUT_OF_AREA`로 실패하기 때문
- 최대 15개, 페이지 없음 (카카오 검색 한 번에 받는 최대 개수). 결과가 없으면 에러가 아니라 `{ "places": [] }`

응답 `PlacesResponse`
```json
{ "places": [ { "id": "8394", "name": "충남대학교", "address": "대전 유성구 대학로 99", "location": { "lat": 36.3664, "lng": 127.3446 } } ] }
```

내부 동작 (2026-10-25 구현, 카카오 응답으로 확인):
- 카카오 키워드 검색을 대전을 감싸는 사각형(`rect`, 위도 36.18~36.50·경도 127.24~127.56) 안에서 부른다. `near`가 있으면 좌표(`x`·`y`)만 넘기고 정렬은 카카오 기본 정확도순으로 둔다. 카카오가 정확도순에도 위치를 반영해서 대전역 근처에서 `우송대학교`는 서캠퍼스가 먼저, `스타벅스`는 가까운 지점(은행동점 697m)이 먼저 나온다. 거리순(`sort=distance`)이면 `우송대학교`에 수영장·체육관이 서캠퍼스보다 먼저 나와서 쓰지 않는다
- 사각형에 세종시 남쪽 등 대전 밖도 들어가서(`세종시청`도 나옴) 결과 주소가 `대전`으로 시작하는 것만 남긴다
- 키워드 검색은 주소도 찾는다. 그 주소에 상가·건물이 있으면 그 장소들이 나온다 (`대전 동구 동대전로 171` → 우송대학교 서캠퍼스 등)
- 대전 안 결과가 없으면 주소 검색을 한 번 더 부른다. 지역 제한이 없어 전국 30개를 받아 대전만 남기고 `near`가 있으면 서버가 거리순으로 정렬한다. 상가가 없는 주택가 주소는 주로 이쪽에서 찾는다
- 주소로 찾은 결과는 `name`이 주소와 같고 `id`는 `address:<주소>`

출발지가 현재 위치일 때(FR-003) 입력칸에는 "현재 위치"라고 표시하고 기기 좌표를 그대로 경로 검색에 쓴다. 좌표를 주소로 바꾸는 API는 두지 않는다 (v0.4).

## 3. 경로 검색

### POST /api/routes/search
인증 불필요.

요청 `RouteSearchRequest`
```json
{ "origin": { "lat": 36.3664, "lng": 127.3446 }, "destination": { "lat": 36.3512, "lng": 127.3781 }, "mode": "night" }
```

응답 `RouteSearchResponse`
```json
{
  "recommended": "safe",
  "routes": [
    { "type": "shortest", "distanceM": 2140, "durationS": 1830, "safetyScore": 46, "level": "caution", "path": [ ... ], "segments": [ ... ], "facilityCounts": { ... } },
    { "type": "safe",     "distanceM": 2380, "durationS": 2040, "safetyScore": 78, "level": "safe",    "path": [ ... ], "segments": [ ... ], "facilityCounts": { ... } }
  ],
  "sameRoute": false
}
```

`segments`의 한 구간 (`Segment`)
```json
{ "path": [ { "lat": 36.3664, "lng": 127.3446 }, { "lat": 36.3661, "lng": 127.3448 }, { "lat": 36.3660, "lng": 127.3449 } ], "distanceM": 52, "safetyScore": 82, "level": "safe" }
```

경로의 시설 개수 (`FacilityCounts`)
```json
{ "street_light": 14, "security_light": 6, "cctv": 3, "emergency_bell": 1, "police": 0 }
```

- 구간은 경로를 약 50m씩 나눈 것이다 (REQUIREMENTS 안전점수 규칙). 프론트는 구간마다 `path`를 `level` 색으로 그리고 구간을 순서대로 이어 그리면 경로 전체가 된다 (FR-008). v0.3까지는 시작·끝 두 점(`from`·`to`)만 있어서 구간 안에서 길이 꺾이면 직선으로 이어져 건물을 가로질렀다. `from`·`to`는 `path`의 처음·끝과 같아 v0.4에서 뺐다
- 경로의 `level`은 경로 점수(`safetyScore`)의 등급이고 구간 `level`과 기준이 같다 (70 이상 `safe`, 40~69 `caution`, 39 이하 `danger`). 화면이 등급 기준값을 따로 두지 않게 서버가 같이 준다 (2026-10-27, PR #33 승민 제안)
- `facilityCounts`는 경로 화면 펼침 "경로 주변 안심시설"에 쓰는 시설 종류별 개수다 (FR-007, 2026-11-17). 경로 선 전체에서 30m 안 시설을 세고 종류별로 같은 좌표는 한 곳이다(안전점수와 같은 지점 규칙). 구간 개수를 더한 값이 아니라서 구간 경계 근처 시설도 한 번만 센다. 0인 종류도 5종 키가 모두 있고 지도에 띄우지 않는 가로등·보안등도 들어간다. `sameRoute`면 두 경로의 개수가 같다. 웹 펼침은 이 값을 그대로 쓴다 (2026-11-18 PR #79. 그 전에는 웹이 `/facilities`로 받은 시설을 직접 셌다)
- `mode`는 프론트가 정해서 보낸다 (FR-005: 일몰시각 자동 판별이든 수동 토글이든 서버는 결과만 받는다)
- `mode`와 무관하게 두 경로를 모두 돌려주고 `recommended`만 바뀐다. 프론트는 추천 경로를 기본 표시하고 탭으로 전환
- 안심경로가 최단경로와 같아도 `routes`에는 `shortest`·`safe`를 둘 다 담고(`path`·점수 등 내용이 같음) `sameRoute: true`로 알린다. 그래서 `recommended`에 해당하는 경로는 항상 `routes` 안에 있다. 프론트는 `sameRoute`면 경로 카드를 하나만 두고 "최단경로와 안심경로가 일치해요"라고 안내한다 (v0.3, 2026-10-13 승민 질문으로 정리. v0.2는 "하나만 담고 `type`은 `shortest`"라 밤에는 `recommended: "safe"`인 경로가 없었음. 안내 문구는 S3 화면에 맞춤 — PR #22, 2026-10-22. 그 전 예시는 "최단경로가 곧 안심경로")
- "같다"는 안심경로 계산 결과가 최단경로와 같은 경로라는 뜻이다. B안이면 최단보다 5점 이상 높고 30% 넘게 돌아가지 않는 후보가 없을 때다 (아래 "구현 상태"). 다른 후보의 점수가 더 높아도 이 기준을 넘지 못하면 같다고 본다 — 귀갓길 200쌍에서 같은 경로로 나오는 169쌍 중 48쌍이 그렇다 (2026-11-22 설문 가중치·상한으로 다시 돌림, `docs/safety-score-experiment.md`. 그 전 서버는 164쌍 중 48쌍, 우회 20%였을 때는 168쌍 중 52쌍, 60쌍 때는 45쌍 중 19쌍). 그래서 `sameRoute`가 "최단경로의 점수가 가장 높다"는 뜻은 아니다
- 대상 지역(대전광역시 전체) 밖 좌표는 400 `OUT_OF_AREA`. 출발·도착 근처에 길이 없거나 너무 먼 경우 등 실패 이유별 코드는 공통 규칙의 에러 표
- 성공은 200 (검색이라 201이 아님). 본문 형식이 틀리면(좌표가 `{ lat, lng }` 숫자가 아님, `mode`가 `day`·`night`가 아님) 400 `INVALID_INPUT`

내부 동작: 안심경로는 **B 기본 + A 보강**으로 계산한다 (2026-10-18 확정, ROADMAP "결정된 것"). 카카오 `route_mode` 후보를 안전점수로 비교하고 후보가 서로 비슷하거나 최고 점수도 낮으면 경유지를 넣은 후보를 더한다. 응답 형식은 이 문서를 따른다. A 보강은 승민 경유지 실험(PR #51, `docs/waypoint-experiment.md`)을 거쳐 시연 버전에 승민 안 조건으로 붙이기로 했고(2026-11-23 PR #93), 2026-11-24 기준 숫자(겹침 98% 또는 70점 미만)를 정해 서버에 붙였다 (PR #101, 아래 구현 상태 "A 보강")

구현 상태 (2026-10-25, 카카오 응답으로 확인):
- **안심경로는 B안으로 고른다.** 최단(`SHORTEST`)과 넓은 길 우선(`BROAD_FIRST`)을 함께 부르고 후보마다 안전점수를 매긴다. 넓은 길 우선이 최단보다 **5점 이상 높고 30% 넘게 돌아가지 않으면** 안심경로, 아니면 최단경로를 그대로 담고 `sameRoute: true`. 편안한 길(`ACCESSIBLE`)은 고르는 결과를 바꾸지 않아 부르지 않는다. 근거는 귀갓길 60쌍 분석이고 200쌍으로 다시 확인했다(다른 길 18%, 우회 최대 +23.5%, 2026-11-04, `docs/safety-score-experiment.md`. 설문 가중치·상한을 넣으면 다른 길 15.5%, 2026-11-22). 우회 한도는 2026-11-04 20% → 30% 확정(승민 PR #51 제안·상협 동의, 20%였을 때 다른 길 16%), 5점은 2026-10-25 MVP 임시값을 2026-11-23 확정했다(승민 의견·상협 동의, PR #93). 2026-11-24부터는 조건이 맞으면 경유지 경로도 같은 규칙으로 함께 비교해서 안심경로가 넓은 길 우선이 아니라 경유지 경로일 수 있다 (아래 "A 보강")
- 안전점수: 구간마다 구간 선에서 30m 안 시설의 `facility_types.weight` 합(원점수)을 로그로 0~100점으로 바꾼다 (원점수 1 → 29점, 5 → 75점, 10 이상 → 100점). 가로등·보안등은 합쳐 구간당 5개까지만 더한다 (2026-11-19 확정, PR #84). 가중치는 설문 AHP로 구한 "가로등·보안등의 몇 배"라 소수다 — 가로등·보안등 1 · CCTV 0.99 · 안심벨 0.75 · 지구대 3.77 (11/21까지 응답 21명, 2026-11-22 PR #87. 그 전은 1 · 1 · 3 · 5 · 10에 상한 없음). 경로 점수는 구간 점수의 거리 가중 평균. 두 후보의 모든 구간을 DB 쿼리 한 번에 센다. 종류별로 같은 좌표는 한 곳으로 센다(지점, 2026-11-04) — 같은 자리에 CCTV가 여러 대여도 한 번이고 좌표는 반올림하지 않고 완전히 같을 때만 같은 곳이다(`ST_AsBinary`, 4장 마커 묶기와 같은 규칙). 대수로 셀 때와 200쌍에서 고르는 길은 같고(우회 20%·30% 모두) 점수만 조금 바뀐다 (`docs/safety-score-experiment.md` "200쌍으로 늘림" 5번). 같은 좌표가 있는 것은 CCTV·안심벨뿐이다
- 제보 감점 (FR-010, 2026-11-24): 구간 선에서 30m 안에 최근 30일 제보를 올린 사람이 3명 이상이면 그 구간 원점수에서 5를 한 번 빼고(더 쌓여도 같음) 0보다 작아지면 0으로 둔다. 사람은 익명 제보자 키(`reports.reporter_key`)로 세서 같은 회원이 여러 번 올리면 한 명이고 탈퇴해도 키가 남아 탈퇴 전과 같게 센다 (6장). 감점할 구간은 시설 점수 쿼리와 따로 고르고 동시에 돌린다 — 200쌍 실험 스크립트는 시설 점수만 센다(제보는 날마다 바뀌어서). 제보 쿼리만 실패해도 502 `EXTERNAL_API_ERROR`다 (감점이 빠진 점수는 주지 않는다). 응답 모양은 그대로이고 감점된 구간은 점수·색으로만 보인다. 점수는 요청마다 DB로 다시 세서 제보가 쌓이면 다음 검색부터 바로 반영된다(캐시는 카카오 경로만). 같은 요청(캐시)이 로컬 서버에서 0.35 → 0.46초로 약 0.1초 늘었는데, DB 안에서 감점 쿼리는 2.5ms(265구간, 시설 점수 쿼리 59ms)라 구간 선 문자열을 한 번 더 보내는 비용으로 본다 (2026-11-24 상협 PC)
- **A 보강 (경유지 후보, FR-006, 2026-11-24)**: 최단·큰길 겹침이 98% 이상이거나 둘 중 높은 점수가 70점 미만이면(승민 안 조건, 숫자와 밀집도 상한은 2026-11-24 승민 의견·상협 동의로 정함 — PR #101. 경유지를 고르는 나머지 값은 실험 값 그대로), 최단·큰길마다 근처 안심시설 밀집 지점 1~3개를 경유지로 넣은 경로를 같은 `route_mode`로 더 불러 B안 후보와 같은 규칙(5점 이상, 우회 30% 이하)으로 함께 비교한다. 검색당 카카오는 최대 4건이다. 경유지는 최단·큰길에서 100m 안, 기준 경로에서 60m 밖, 출발·도착에서 150m 밖의 시설 중 밀집도(지점 반경 30m 안 원점수 — 점수와 같은 식이라 가로등·보안등은 5개까지) 5 이상을 높은 순으로 최대 3개, 서로 300m 이상, 출발 → 경유지 → 도착 직선 합이 최단의 1.3배 이하로 고르고 경로를 따라 출발에 가까운 순으로 넘긴다. 왔던 길을 되돌아가는 경유지 경로(10m 넘게)는 뺀다. 경유지 경로도 `route_cache`에 경유지까지 넣어 24시간 둔다(`waypoints`). 보강은 덤이라 경유지 조회·카카오(한도 초과 포함)·점수 중 무엇이 실패해도 검색은 실패시키지 않고 B안 후보로만 고른다 — 서버 로그에만 에러 코드를 남긴다 (2026-11-24 상협). 200쌍(11/23 실험 응답)에서 경유지를 부르는 쌍은 68%, 다른 길은 31 → 37쌍이다 (`docs/waypoint-experiment.md` "쓰는 조건 숫자별"). 로컬 서버(상협 PC)에서 새 검색 1.2~2.3초, 보강한 같은 요청 0.74~0.81초(보강하지 않으면 0.30초)다 — 경유지 후보 SQL은 DB 안에서 3~56ms이고 후보 조회 → 경유지 경로 캐시 → 경유지 점수로 DB 왕복이 세 번 더 이어져서다 (2026-11-24). 배포 주소(merge 뒤)에서는 보강하는 검색의 같은 요청이 중앙값 0.84~1.02초, 보강하지 않으면 0.37초다 (실험 쌍 3개 × 10번)
- 시설 데이터를 적재하기 전에는 모든 구간이 0점이라 늘 `sameRoute: true`다. DB가 없거나 안전점수 쿼리가 실패하면 502 `EXTERNAL_API_ERROR` (점수 없이 경로만 주면 모든 길이 위험으로 보여서)
- 시설 개수(`facilityCounts`)는 점수에 쓰는 구간을 후보별로 묶어 넘기고 점수 쿼리와 같은 "선 근처 지점" SQL 조각으로 후보 번호마다 센다. 두 후보를 쿼리 한 번에 세고 점수 쿼리와 동시에 돌린다. 경로 선 하나를 통째로 넘기면 14.7km 경로의 같은 요청(캐시)이 약 8초 걸려서 구간으로 넘긴다(구간이면 약 0.9초, 개수를 세지 않던 때 약 0.7초). 이 쿼리만 실패해도 502 `EXTERNAL_API_ERROR` — 개수가 빠진 반쪽 응답은 주지 않는다 (2026-11-17, 로컬 서버)
- 넓은 길 우선만 경로를 못 찾으면(4xx) 최단경로로 답하고 한도 초과(아래 요청자 한도 429 포함)·카카오 장애(5xx)면 최단경로만 보여 주지 않고 그 에러로 답한다
- 구간은 경로를 길이가 같은 조각으로 나눈다. 구간 수 = 전체 길이 / 50m 반올림(최소 1)이라 한 구간은 40~67m(경로가 75m보다 짧으면 구간 하나). 경계는 경로 위 두 점 사이를 직선으로 보간해 만든다
- 구간 `distanceM`의 합은 경로 `distanceM`(카카오 `totalDistance`)보다 조금 작다. 구간 거리는 경로 좌표로 잰 길이이고 9월 실험 응답 30개에서 좌표 길이는 카카오 거리의 90~100%였다. 구간 비율(FR-008)은 구간끼리의 비율이라 영향이 없다
- 대전 안인지는 `/places`와 같은 대전 사각형(위도 36.18~36.50·경도 127.24~127.56)으로 본다. 좌표로 구를 찾는 API를 더 부르지 않으려고 사각형으로 두어서 세종시 남쪽 등 사각형 안의 대전 밖 좌표는 `OUT_OF_AREA`가 아니다
- 같은 요청은 카카오를 한 번만 부른다 (CLAUDE.md, 하루 1,000건). 좌표를 소수점 4자리(약 10m)로 반올림해 카카오 호출과 캐시 키에 같이 쓰고 성공한 응답만 `route_cache`에 24시간 둔다 (ERD). 같은 요청이 동시에 오면 먼저 온 호출 하나를 같이 기다린다. 캐시에 있으면 0.1~0.2초, 없으면 약 1초 (2026-10-25 대전역 → 우송대 1.3km, 로컬 서버). 배포 주소(Vercel 서울)에서는 대전 9개 경로(1.0~14.7km)를 두 번씩 재서 새 검색 0.61~2.51초(중앙값 0.77초 — 2초를 넘은 것은 첫 요청 직후 한 번), 같은 요청 0.44~1.39초(중앙값 0.70초) (2026-11-18, 상협 PC에서 curl). 같은 요청도 로컬보다 느린 것은 오가는 시간(health만 0.3초)에 안전점수·시설 개수를 요청마다 DB로 다시 세서다. 첫 요청(health)은 2.97초로 함수가 새로 뜬 것으로 보인다. 2026-11-12 첫 측정(대전역 → 대전시청, 한 번)은 새 검색 1.97초·같은 요청 0.40초
- 카카오 `status` → 에러 코드: `SAME_POINT` 400 `INVALID_INPUT`, `TOO_FAR_AWAY` 400 `TOO_FAR`, `START_LINK_NOT_FOUND` 404 `ORIGIN_UNREACHABLE`, `END_LINK_NOT_FOUND` 404 `DESTINATION_UNREACHABLE`, 그 밖(`ROUTE_RESULT_NOT_FOUND`, `TOO_MANY_SEARCH_LINK` 등) 404 `ROUTE_NOT_FOUND`. 카카오는 경로를 못 찾아도 HTTP 200에 `status`로 알려 준다. 반올림한 출발·도착이 같으면 카카오를 부르지 않고 400 `INVALID_INPUT`
- 하루 한도 초과는 카카오 HTTP 429 또는 HTTP 400 + `code: -10`(카카오 공통 에러 문서)으로 보고 503 `QUOTA_EXCEEDED`. 그 밖의 카카오 실패·5초 무응답은 502 `EXTERNAL_API_ERROR`
- 요청자 하루 한도 (2026-12-09): 경로 검색은 로그인 없이 쓴다. 그래서 한 요청자가 좌표를 바꿔 가며 검색하면 카카오 하루 1,000건을 혼자 다 쓸 수 있다. 이를 막으려고 캐시에 없어 카카오를 부르기 직전에 요청자(IP)마다 한국 날짜 하루 300건까지 센다. 검색 한 번이 2~4건이라 IP 하나로 75~150번 검색할 수 있다. 300건을 넘으면 카카오를 부르지 않고 429 `RATE_LIMITED`로 답한다. 캐시에 있는 같은 요청은 세지도 막지도 않아서 한도에 걸린 뒤에도 이미 찾은 경로는 나온다
  - 요청자는 `X-Forwarded-For`의 첫 값이다. Vercel이 이 헤더를 실제 IP로 덮어써 클라이언트가 지어 보낼 수 없다. IPv6는 앞 64비트로 묶는다 (기기가 같은 /64 안에서 주소를 바꿔 가며 써서)
  - DB(`walk_call_usage`, ERD)에는 IP 대신 HMAC(한국 날짜·IP)와 날짜·호출 수만 두고 서버 로그에도 IP를 남기지 않는다. 키는 `FAVORITES_KEY`에서 뽑아 새 환경변수가 없다
  - 넓은 길 우선이 이 한도에 걸리면 최단경로만 보여 주지 않고 429로 답한다. A 보강 경유지 경로가 걸리면 다른 보강 실패와 같게 B안 결과로 답한다
  - DB·키가 없거나 테이블이 없거나 쿼리가 실패하면 세지 않고 통과시킨다. 그때는 카카오 한도(503)가 마지막 방어선이다. IP를 바꿔 가며 부르는 요청자는 막지 못한다
- 대전 안에서는 먼 거리도 경로가 나온다 (반석역 → 대덕구 동쪽 20km, 2026-10-25). `TOO_FAR`는 대전 안에서는 거의 나오지 않는다

## 4. 안전 시설

### GET /api/facilities?bbox=36.35,127.33,36.37,127.36
FR-002 안전시설 아이콘 표시용. **CCTV·안심벨·지구대만** 돌려준다. 가로등·보안등은 합쳐 7만 개가 넘어 지도에 띄우지 않고 안전점수 계산에만 쓴다 (2026-10-14 승민 제안·상협 동의, REQUIREMENTS FR-002). 표시 대상도 대전 전체 3,463개(2026-11-30 정제 기준대로 다시 적재한 뒤 CCTV 2,860 · 안심벨 572 · 지구대 31, 같은 좌표를 묶으면 2,753곳 — CCTV 2,290 · 안심벨 432 · 지구대 31. 처음 적재는 3,590개·2,848곳)라 지도 홈(S1)에서는 **줌 레벨이 일정 이상일 때만 호출**하고 bbox를 좁게 잡는다.

경로 화면(S3)은 안심벨·지구대를 늘 보여 주려고(REQUIREMENTS FR-002) 줌 레벨과 상관없이 대전 사각형을 3.5km 고정 격자(11×9칸)로 나눠 화면에 들어온 칸 중 아직 안 받은 칸만 부른다 (2026-10-29 PR #45, 격자는 2026-11-18 PR #76, `FacilityLayer`의 `wide`). 칸 하나가 4km 상한 안이라 서버는 바꾸지 않았다. 끝까지 축소해도 부를 칸 수가 정해져 있어 앞에서 받은 범위에만 점이 몰리지 않는다 (PR #45 때는 조각이 30개를 넘으면 새로 부르지 않았다). CCTV는 응답에는 받지만 경로 화면에서는 오버레이를 만들지 않는다.

- `bbox` (필수) = 남서 lat,lng, 북동 lat,lng. 가로·세로가 각각 4km를 넘으면 400 `BBOX_TOO_LARGE` (2026-10-15 PR #14에서 승민 제안·상협 동의. v0.4 초안은 2km였는데 폰 레벨 5·PC 레벨 4 화면이 2km를 넘어 아이콘이 안 나와서 늘렸다. 4km면 한 번에 최대 약 610개(같은 좌표를 묶지 않으면 약 720개)라 클러스터러 없이 그린다)
- `type`은 `cctv`·`emergency_bell`·`police` 중 하나이고 값은 ERD `facility_types.code`와 같다
- `id`는 지도를 옮길 때 bbox가 겹쳐 같은 시설이 다시 올 때 마커 중복을 거르는 데 쓴다
- CCTV·안심벨이 같은 좌표에 여러 개인 곳(CCTV는 461곳)은 마커 하나로 묶는다. CCTV·안심벨을 지점으로 세기로 정해서다 (2026-11-04, ROADMAP "결정된 것"). 서버가 묶어서 준다 — 종류와 좌표가 모두 같을 때만(반올림하지 않음), `id`는 그 좌표의 가장 작은 id, 응답 모양은 그대로 (2026-11-04 승민 제안·상협 동의, PR #50 댓글). 같은 좌표의 행은 bbox에 같이 들어오거나 같이 빠져서 범위가 겹쳐도 같은 자리는 늘 같은 id다
- 형식이 틀리면(숫자 4개가 아님, 위도·경도 범위 밖, 남서가 북동보다 북쪽·동쪽) 400 `INVALID_INPUT`. DB가 없거나 실패하면 502 `EXTERNAL_API_ERROR`
- bbox가 대전 밖이면 에러가 아니라 빈 목록이다

구현 상태 (2026-10-25, 정제 데이터로 확인):
- 가로·세로는 프론트 `FacilityLayer`와 같은 식으로 잰다 (가로는 남쪽 변, 세로는 서쪽 변, 하버사인). 식이 다르면 프론트가 4km 안이라고 보낸 범위를 서버가 거절할 수 있어서다
- DB에서 `location` GIST 인덱스로 찾고 bbox 경계 위의 점도 넣는다. 남·북 변을 위도선이 아니라 대원으로 이어서 생기는 차이는 4km 범위에서 0.3m보다 작다
- 시설 데이터를 DB에 적재하기 전이라 정제 결과(`data/processed` 5종 75,251건)를 임시 테이블에 넣고 같은 SQL로 확인했다. 한 번에 최대 716개(4km × 4km), PC 레벨 4 화면(3.8 × 1.9km) 352개, 폰 레벨 5 화면(1.5 × 3.4km) 252개. 가장 촘촘한 4km 범위도 DB 안 실행 시간은 6ms
- `id` 순으로 돌려준다. 화장실 비상벨은 넣고 점검 불량 비상벨 3건과 주소와 300m 넘게 어긋난 CCTV·보안등 행(406건)은 다시 적재할 때 뺀다. 지도에서 위치를 확인한 안심벨 10행은 남긴다 (2026-11-23 정함·11/24 고침, ROADMAP "결정된 것" 정제 기준). 2026-11-30 이 기준대로 다시 적재했다. 바로 위·아래의 716·352·252개와 143조각 확인은 다시 적재 전 기록이다
- 같은 좌표 묶기 (2026-11-04): `DISTINCT ON (type, ST_AsBinary(location))`에 `id` 순 정렬로 그 자리의 가장 작은 id를 남긴다. 위의 716·352·252개는 묶기 전 숫자다. 대전 전체를 서로 겹치는 3.8km 조각 143개로 불러 보니 한 응답 안에 종류·좌표가 같은 마커는 없고 모은 곳 수가 CCTV 2,382 · 안심벨 435 · 지구대 31로 정제 결과와 같았다. 다시 적재한 뒤(2026-11-30) 배포 서버를 대전 사각형 110칸으로 불러 세니 CCTV 2,290 · 안심벨 432 · 지구대 31로 새 정제 결과와 같았다. 겹치는 조각에서 같은 자리는 늘 같은 id였다. 조각 하나 최대 419개

응답 `FacilitiesResponse`
```json
{ "facilities": [
  { "id": 51877, "type": "cctv", "location": { "lat": 36.3622, "lng": 127.3471 } },
  { "id": 74012, "type": "emergency_bell", "location": { "lat": 36.361, "lng": 127.345 } }
] }
```

## 5. 인증

카카오 로그인을 서버가 처리한다 (FR-011, 2026-11-13). 웹이 카카오 JS SDK(JS 키)로 인가 코드를 받아 넘기면, 서버가 REST 키와 클라이언트 시크릿으로 카카오 토큰을 받고 회원을 찾거나 만들어 우리 로그인 토큰을 준다. REST 키가 웹 주소창·번들에 나오지 않게 하려고 이 흐름을 골랐다 (노션 "서버 카카오 로그인 설계 (FR-011)"). 이메일·비밀번호 가입은 화면이 없어 만들지 않는다 (초안의 `signup`·`login`은 뺐다).

네이버·구글도 같은 구조로 붙였다 (2026-11-17, 11/20 발표 전에 완성한다고 밝힘). 웹은 SDK 없이 그 서비스의 인가 주소로 보내고 돌아온 인가 코드를 서버에 넘긴다. 서버가 Client Secret으로 토큰을 받고 회원 정보(네이버 `response.id`·별명, 구글 OpenID `sub`·`name`)를 받는다. 이메일은 받지 않는다 (구글 `scope=openid profile`, 네이버 동의항목 별명만). 같은 사람이 카카오·네이버·구글로 로그인하면 회원이 따로 생긴다 (`users`는 provider와 회원번호로 구분).

- 로그인 토큰은 HS256 JWT, `sub`는 회원 id, 유효 기간 7일. 리프레시 토큰은 없어 지나면 다시 로그인한다. 카카오·네이버·구글 토큰은 저장하지 않는다
- 셋 다 웹 주소의 루트(`/`)로 돌아와서 웹은 보낼 때 `{ state, provider, purpose }`를 sessionStorage에 두고 돌아왔을 때 꺼내 어느 서비스·무슨 일(로그인/탈퇴 확인)인지 고른다. state가 다르면 서버에 보내지 않는다 (CSRF 방지)
- 구글은 앱 안 브라우저(웹뷰)에서 로그인을 막는다 (403 `disallowed_useragent`). 웹은 카카오톡 안이면 등대를 외부 브라우저로 다시 열고(`kakaotalk://web/openExternal`) 그 밖의 앱 안 브라우저면 "사파리·크롬에서 열어 주세요"를 보여 준다
- 로그아웃은 서버를 부르지 않고 웹이 토큰을 버린다. 버린 토큰도 7일 안에는 쓸 수 있다 (토큰을 서버에 저장하지 않아서)
- 웹은 `{ accessToken, user }`를 localStorage에 두고 앱을 다시 열면 `GET /auth/me`로 확인한다
- 서비스가 `error`를 붙여 돌려보내면 웹은 `access_denied`(사용자가 취소)만 안내 없이 넘기고 그 밖(카카오톡 로그인 시간 초과 `timeout` 등)은 로그인 실패로 알린다. 탈퇴할 때 401(토큰 만료·이미 탈퇴)이면 로그아웃시키고 "다시 로그인한 뒤 탈퇴해 주세요"를 보여 준다. 네이버·구글 회원은 서비스 확인 화면으로 보내기 전에 `GET /auth/me`로 먼저 확인한다 (2026-11-18)

### POST /api/auth/kakao
요청 `KakaoLoginRequest`
```json
{ "code": "카카오가 준 인가 코드", "redirectUri": "https://deungdae-map.vercel.app/" }
```
→ 200 `AuthResponse`
```json
{ "user": { "id": 5, "nickname": "민수", "email": null, "provider": "kakao" }, "accessToken": "eyJ..." }
```

- `redirectUri`는 웹이 카카오 인가 요청에 쓴 값과 같아야 하고 허용된 웹 주소(`http://localhost:5173`, 서버 환경변수 `CORS_ORIGINS`)의 루트(`/`)만 받는다. 카카오 콘솔에 등록한 리다이렉트 URI도 이 두 개다 (EXTERNAL_APIS)
- 카카오 회원번호로 회원을 찾고 없으면 만든다. 있으면 닉네임을 최신 값으로 고친다. 닉네임이 비면 "등대 회원"
- 동의항목은 닉네임만이라 `email`은 늘 null이다. 카카오 이메일은 비즈 앱 전용이다 (EXTERNAL_APIS)
- 회원을 새로 만들 수도 있지만 로그인이라 201이 아니라 200

### GET /api/auth/me  (인증 필요)
→ 200 `MeResponse`
```json
{ "user": { "id": 5, "nickname": "민수", "email": null, "provider": "kakao" } }
```

### POST /api/auth/naver · POST /api/auth/google
요청 `SocialLoginRequest`
```json
{ "code": "네이버·구글이 준 인가 코드", "redirectUri": "https://deungdae-map.vercel.app/", "state": "인가 요청에 보낸 state" }
```
→ 200 `AuthResponse` (카카오와 같은 모양, `user.provider`가 `"naver"`·`"google"`, `email`은 null)

- `state`는 네이버에 필수다 (네이버가 토큰을 바꿀 때 같이 받는다). 없으면 400. 구글은 보내도 쓰지 않는다
- `redirectUri` 규칙과 회원 찾기·만들기·닉네임 고치기는 카카오와 같다. 닉네임(구글은 이름)이 비면 "등대 회원"

### DELETE /api/auth/me  (인증 필요)
→ 204 (본문 없음). 탈퇴 — 그 서비스의 연결을 끊은 뒤 `users` 행을 지운다(즐겨찾기도 같이 지워진다, 5-1장). 연결 끊기가 실패하면 지우지 않고 502로 답해 다시 시도하게 한다

- 카카오 회원: 본문 없음. 어드민 키로 카카오 연결을 끊는다. 사용자가 카카오에서 이미 연결을 끊었어도(카카오 `-101`) 지운다. 본문이 와도 쓰지 않는다 (형식이 틀린 본문은 400)
- 네이버·구글 회원: 연결을 끊으려면 그 사용자의 토큰이 필요한데 서버는 토큰을 저장하지 않아서 웹이 그 서비스 로그인을 한 번 더 거쳐 받은 코드를 본문으로 보낸다. 서버는 새 토큰을 받아 회원번호가 로그인한 회원과 같은지 보고 같으면 연결을 끊고(네이버 토큰 삭제 `grant_type=delete`, 구글 `oauth2.googleapis.com/revoke`) 회원을 지운다 (2026-11-17)

요청 (네이버·구글 회원) `SocialLoginRequest`
```json
{ "code": "다시 받은 인가 코드", "redirectUri": "https://deungdae-map.vercel.app/", "state": "인가 요청에 보낸 state" }
```

| HTTP | code | 상황 |
|---|---|---|
| 400 | INVALID_INPUT | 본문 형식이 틀림, 허용되지 않은 `redirectUri`, 네이버 로그인에 `state`가 없음 |
| 400 | INVALID_INPUT | 네이버·구글 회원 탈퇴에 본문이 없음("탈퇴하려면 네이버 로그인을 한 번 더 해 주세요"), 다시 로그인한 계정이 로그인한 회원과 다름("로그인한 계정과 다른 네이버 계정이에요…" — 끊지도 지우지도 않는다. 네이버는 계정 고르기 화면이 없어 "네이버에서 로그아웃한 뒤"를 안내한다) |
| 401 | UNAUTHORIZED | 서비스가 인가 코드를 거부함 — 카카오 만료·재사용(KOE320)·다른 주소(KOE303), 네이버 `invalid_request`·`invalid_grant`(HTTP 200에 `error`로 온다), 구글 400 `invalid_grant`. "카카오(네이버·Google) 로그인을 다시 해 주세요" |
| 401 | UNAUTHORIZED | `Authorization: Bearer`가 없음("로그인이 필요해요"), 토큰이 틀리거나 만료, 탈퇴한 회원 |
| 502 | EXTERNAL_API_ERROR | 서비스 장애·5초 무응답, 서버 설정 문제(KOE010·KOE101, 네이버 `invalid_client`, 구글 `invalid_client`·`redirect_uri_mismatch`, 키·시크릿·`JWT_SECRET` 없음), DB 실패 |

## 5-1. 즐겨찾기

회원이 자주 가는 장소와 경로를 서버에 저장한다 (FR-012, 2026-11-22). 모두 `Authorization: Bearer <accessToken>`이 필요하다. 웹은 로그인하거나 앱을 다시 열 때 목록을 불러온다. ☆를 누르면 화면을 먼저 바꾼 뒤 저장해서 실패하면 되돌린다. 401이면 웹은 로그아웃시키고 다시 로그인하라고 안내한다 (탈퇴할 때의 401과 같게, 5장).

- **장소**는 `Place` 그대로(이름·주소·좌표), **경로**는 출발지·도착지만 저장한다. 경로를 고르면 웹이 출발지·도착지를 채운 S2로 가서 다시 검색한다 — 점수와 경로 모양은 시설 데이터·낮밤에 따라 달라져 저장하지 않는다. 같은 출발·도착은 서버 캐시(24시간)에서 나와 도보 API를 다시 부르지 않는다
- 출발지가 "현재 위치"인 경로는 `origin: null`로 저장하고 불러올 때 그때의 현재 위치에서 출발한다
- **장소 정보는 서버가 AES-256-GCM으로 암호화해 저장한다** (NFR-004). 같은 곳은 장소 ID 대신 HMAC 값으로 확인한다 — 장소 ID에도 주소(`address:…`)·좌표(`map:…`)가 들어 있어서. DB만 봐서는 위치를 알 수 없다 (ERD `favorite_places`·`favorite_routes`)
- 회원당 장소·경로 각 50개까지. 대전 사각형 밖 좌표는 저장하지 않는다(불러와도 경로를 못 찾는 곳이라서). 탈퇴하면 같이 지운다

### GET /api/favorites  (인증 필요)
→ 200 `FavoritesResponse` (저장한 순서, 오래된 것 먼저)
```json
{
  "places": [ { "id": 3, "place": { "id": "8394", "name": "충남대학교", "address": "대전 유성구 대학로 99", "location": { "lat": 36.3664, "lng": 127.3446 } } } ],
  "routes": [ { "id": 7, "name": "현재 위치 → 충남대학교", "origin": null, "destination": { "id": "8394", "name": "충남대학교", "address": "대전 유성구 대학로 99", "location": { "lat": 36.3664, "lng": 127.3446 } } } ]
}
```
- 서버 키가 저장할 때와 달라 풀지 못하는 행은 목록에서 빼고 서버 로그에만 남긴다 (한 행 때문에 목록 전체가 안 뜨지 않게)

### POST /api/favorites/places  (인증 필요)
요청 `AddFavoritePlaceRequest` `{ "place": Place }` → 새로 저장하면 201, 이미 저장한 곳이면 200. 본문은 둘 다 `FavoritePlaceResponse` `{ "place": FavoritePlace }`

### POST /api/favorites/routes  (인증 필요)
요청 `AddFavoriteRouteRequest` `{ "name": "대전역 → 충남대학교", "origin": Place | null, "destination": Place }` → 새로 저장하면 201, 같은 출발·도착이 있으면 200. 본문은 `FavoriteRouteResponse` `{ "route": FavoriteRoute }`

### DELETE /api/favorites/places/:id · DELETE /api/favorites/routes/:id  (인증 필요)
→ 204. `:id`는 `FavoritePlace.id`·`FavoriteRoute.id`. 지울 것이 없거나 남의 즐겨찾기 번호여도 204 (그 회원의 행만 지운다)

| HTTP | code | 상황 |
|---|---|---|
| 400 | INVALID_INPUT | 본문 형식이 틀림(장소 id·name이 빈 문자열, 좌표가 숫자가 아님, origin이 빠짐), 길이 초과(id 200자 · name 100자 · address 200자 · 경로 name 200자), 50개 초과("즐겨찾기는 50개까지 저장할 수 있어요"), `:id`가 양의 정수가 아님 |
| 400 | OUT_OF_AREA | 장소·출발지·도착지 좌표가 대전 사각형 밖 |
| 401 | UNAUTHORIZED | 토큰 없음·만료, 탈퇴한 회원의 토큰으로 저장 |
| 502 | EXTERNAL_API_ERROR | DB 실패, 서버 설정 문제(`FAVORITES_KEY`·`DATABASE_URL` 없음) |

## 6. 제보

회원이 위험한 곳을 제보한다 (FR-009, 2026-11-23). 받는 방식은 2026-11-23에 정했다 (승민 의견·상협 동의, PR #93 — ROADMAP "결정된 것" 제보).

- 회원만 제보한다. 사진은 받지 않는다
- 설명은 200자까지 (화면 S4와 같음, PR #92)
- 탈퇴하면 제보는 남기고 작성자만 지운다 (`reports.user_id` ON DELETE SET NULL, 5장 `DELETE /auth/me`). 제보가 구간 점수에 들어가서 지우면 다른 사람이 보는 점수가 바뀌기 때문이다. 익명 제보자 키(`reporter_key`)는 남겨서 감점에 세는 사람 수도 탈퇴 전과 같다
- 점수 반영(FR-010, 3장 구현 상태): 구간 30m 안 최근 30일 제보가 3건 이상이면 그 구간 원점수에서 5를 한 번 빼고(0보다 작아지면 0) 같은 회원이 그 구간에 여러 번 올린 제보는 1건으로 센다 (2026-11-24 정함, PR #93). 서버는 2026-11-24에 붙였다
  - 사람은 회원 id가 아니라 익명 제보자 키로 센다. 회원마다 무작위 값(`users.report_key`)을 두고 제보를 저장할 때 DB 트리거가 복사한다. 탈퇴하면 `user_id`는 비워지고 키는 남아서 A·B가 같은 곳에 올리고 둘 다 탈퇴해도 2명, A 혼자 3번 올리고 탈퇴해도 1명이다 (2026-11-24 상협). 회원 id로 세면 탈퇴한 제보가 빠지거나 한데 묶여 탈퇴만으로 점수가 바뀐다. 키는 무작위라 회원 행이 지워지면 누구였는지 알 수 없고 API 응답에도 없다
- 지도에 남의 제보를 보여 주는 조회(`GET /reports?bbox=`)는 초안에 있었지만 요구사항(FR-009·010)과 화면(S1~S4)에 없어 만들지 않았다 (2026-11-23 상협). 점수 반영은 서버가 DB에서 바로 센다

### POST /api/reports  (인증 필요 — 회원만)
요청 `CreateReportRequest`
```json
{ "location": { "lat": 36.361, "lng": 127.345 }, "type": "dark", "description": "가로등 고장" }
```
→ 201 `ReportResponse`
```json
{ "report": { "id": 12, "location": { "lat": 36.361, "lng": 127.345 }, "type": "dark", "description": "가로등 고장", "createdAt": "2026-11-23T21:30:00+09:00" } }
```
- `type`은 `dark`(조명 부족)·`no_cctv`(CCTV 없음)·`others`(기타). 우범지역(`suspicious`)은 기준이 애매하고 범죄다발구역 데이터가 없어 뺐다 (PR #92)
- `description`은 선택이다. 앞뒤 빈칸을 지운다. 빠지거나 null이거나 빈칸뿐이면 null로 저장한다
- 응답의 `location`은 보낸 좌표 그대로다. 위치는 PostGIS `geography`로 저장한다(점수 반영 때 구간 30m 안을 찾으려고). 즐겨찾기처럼 암호화하지 않는 것은 공간 조회에 써야 해서다
- 서버 로그에는 제보 위치를 남기지 않는다 (회원과 이어진 위치라서)

| HTTP | code | 상황 |
|---|---|---|
| 400 | INVALID_INPUT | 본문 형식이 틀림(좌표가 숫자가 아님, 모르는 유형, 설명이 글자가 아님), 설명이 200자를 넘음("설명은 200자까지 쓸 수 있어요") |
| 400 | OUT_OF_AREA | 좌표가 대전 사각형 밖 ("대전 안에서만 제보할 수 있어요. 지도를 눌러 대전 안을 골라 주세요") |
| 401 | UNAUTHORIZED | 토큰 없음·만료, 탈퇴한 회원의 토큰 ("로그인이 만료됐어요. 다시 로그인해 주세요") |
| 502 | EXTERNAL_API_ERROR | DB 실패, 서버 설정 문제(`DATABASE_URL` 없음) |

## 7. 개발 순서

| 단계 | 먼저 만드는 엔드포인트 |
|---|---|
| 5~7주 | `GET /health`, `GET /places`, `POST /routes/search` (shortest만) — 데이터 구축과 병행 |
| 8~9주 | `POST /routes/search`에 safe 추가, `GET /facilities` (FR-002가 Must), `GET /daylight` (FR-005) |
| 11주 | `/auth/kakao`, `/auth/me` (FR-011 Could — 서버 카카오 로그인만 앞당김, 2026-11-13) |
| 12주 | `/auth/naver`, `/auth/google`, 네이버·구글 회원 탈퇴 (FR-011, 2026-11-17 — 11/20 발표 전) |
| 13주 | `/favorites` (FR-012, 2026-11-22), `POST /reports` (FR-009, 2026-11-23), `POST /routes/search`에 제보 감점(FR-010)·A 보강(FR-006) (2026-11-24) |

8주차까지 프론트는 이 문서의 JSON 예시를 목(mock) 데이터로 써서 화면을 먼저 만들었다. 9주차에 실제 서버에 연결하고 목 데이터는 지웠다 (PR #32·#38).
