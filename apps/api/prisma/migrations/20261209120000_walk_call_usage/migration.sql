-- 요청자(IP)별 하루 카카오 도보 호출 수 (2026-12-09). docs/ERD.md walk_call_usage, API.md 3장
-- 경로 검색은 로그인 없이 쓰므로 한 요청자가 좌표를 바꿔 가며 검색하면 카카오 도보 하루 무료 한도(1,000건)를 혼자 다 쓸 수 있다.
-- 서버가 카카오를 부르기 직전에 요청자마다 한국 날짜 하루 300건까지 센다 (src/walk/walk-call-limit.service.ts).
-- IP는 저장하지 않는다. requester_key는 HMAC-SHA256(한국 날짜|IP)이고 키는 서버 환경변수 FAVORITES_KEY에서 HKDF로 뽑아 DB에 없다.
-- 날짜가 바뀐 뒤 처음 셀 때 지난 날짜 행을 지워서 하루치만 남는다.
-- 테이블은 `prisma migrate diff --from-schema <이전 schema.prisma> --to-schema prisma/schema.prisma --script`로 만들었고 RLS는 직접 넣었다.
-- 새 테이블만 더한다. 서버는 이 테이블이 없으면 세지 않고 통과시켜서(fail-open) merge 전후 어느 쪽에 공용 DB에 넣어도 된다

-- CreateTable
CREATE TABLE "walk_call_usage" (
    "requester_key" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "walk_call_usage_pkey" PRIMARY KEY ("requester_key","day")
);

-- 서버만 쓰는 테이블이라 Data API로 읽히지 않게 막는다 (다른 테이블과 같게, 정책 없음)
ALTER TABLE "walk_call_usage" ENABLE ROW LEVEL SECURITY;
