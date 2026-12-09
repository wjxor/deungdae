// 프론트·백엔드 공용 타입. docs/API.md "공용 타입"과 항상 같게 유지한다.
// 명세를 바꾸면 이 파일부터 고친다.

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

// 화면 S4 유형: 조명 부족 / CCTV 없음 / 기타 (우범지역은 기준이 애매하고 데이터가 없어 뺐다, 2026-11-23)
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

// 카카오는 사용자가 동의하지 않으면 이메일을 주지 않아 email이 null일 수 있다
export type User = { id: number; nickname: string; email: string | null; provider: SocialProvider };

// 카카오 로그인 (API.md 5장, FR-011). 웹이 카카오에서 받은 인가 코드와, 그때 쓴 redirectUri를 서버에 넘긴다
export type KakaoLoginRequest = { code: string; redirectUri: string };

// 네이버·구글 로그인과 네이버·구글 회원 탈퇴 (5장, FR-011). 웹이 그 서비스에서 받은 인가 코드와 redirectUri를 넘긴다.
// state는 네이버가 토큰을 바꿀 때 인가 요청과 같은 값을 같이 받아서 넘긴다 (구글은 없어도 된다)
export type SocialLoginRequest = { code: string; redirectUri: string; state?: string };

export type AuthResponse = { user: User; accessToken: string };

export type MeResponse = { user: User };

// 즐겨찾기 (API.md 5-1장, FR-012). 회원만 쓰고, 서버는 장소 정보를 암호화해 저장한다 (NFR-004).
// 경로는 출발지·도착지만 저장하고 불러올 때 다시 검색한다 — 점수·경로 모양은 시설 데이터·낮밤에 따라 달라져서
export type FavoritePlace = { id: number; place: Place }; // id는 서버 행 id (place.id는 카카오 장소 ID 등)
export type FavoriteRoute = { id: number; name: string; origin: Place | null; destination: Place }; // origin null = "현재 위치"
export type FavoritesResponse = { places: FavoritePlace[]; routes: FavoriteRoute[] };
export type AddFavoritePlaceRequest = { place: Place };
export type AddFavoriteRouteRequest = { name: string; origin: Place | null; destination: Place };
export type FavoritePlaceResponse = { place: FavoritePlace };
export type FavoriteRouteResponse = { route: FavoriteRoute };
