import { createHmac, hkdfSync } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiException } from '../common/api-exception.js';
import { dbErrorText } from '../common/db-error.js';
import { toKstDate } from '../common/time.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * 요청자(IP) 하나가 한국 날짜 하루에 부를 수 있는 카카오 도보 경로 수.
 * 카카오 무료 한도 1,000건의 30%라 한 요청자가 다 써도 다른 사용자 몫이 남는다.
 * 검색 한 번이 2~4건이라 75~150번 검색할 수 있어, 시연장 와이파이처럼 여럿이 IP 하나를 같이 써도 버틴다
 */
export const WALK_CALLS_PER_DAY = 300;

export const RATE_LIMITED_MESSAGE =
  '오늘 이 네트워크에서 새 경로를 많이 찾아 더 찾을 수 없어요. 이미 찾은 경로는 다시 볼 수 있어요';

const KEY_LENGTH = 32;

/**
 * `FAVORITES_KEY`(32바이트 무작위 값의 base64)에서 요청자 키용 HMAC 키를 HKDF-SHA256으로 만든다.
 * 새 환경변수를 두지 않으려고 즐겨찾기 키에서 용도(info)만 바꿔 뽑는다 (`favorite-crypto.ts`와 같은 방식)
 *
 * @returns 32바이트 키. 값이 없거나 32바이트가 아니면 null (한도를 세지 않는다)
 */
export function deriveLimitKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const master = Buffer.from(raw, 'base64');
  if (master.length !== KEY_LENGTH) return null;
  return Buffer.from(
    hkdfSync('sha256', master, '', 'deungdae-walk-limit', KEY_LENGTH),
  );
}

/**
 * `walk_call_usage.requester_key` — HMAC-SHA256(`한국 날짜|요청자`) hex.
 * 날짜를 같이 넣어 같은 IP도 날마다 키가 달라서, 지난 행이 남아 있어도 날짜끼리 이어 볼 수 없다
 */
export function requesterKey(key: Buffer, day: string, ip: string): string {
  return createHmac('sha256', key).update(`${day}|${ip}`).digest('hex');
}

/**
 * 요청자(IP)별 하루 카카오 도보 호출 한도 (2026-12-09, API.md 3장).
 * 경로 검색은 로그인 없이 쓰므로, 한 요청자가 좌표를 바꿔 가며 검색해 카카오 하루 1,000건을 다 쓰지 못하게 한다.
 *
 * - 지키는 것: 한 요청자의 하루(한국 날짜) 카카오 호출은 300건을 넘지 않는다. 캐시에 있는 경로는 세지 않는다
 *   (`WalkRouteService`가 캐시를 못 쓸 때만 부른다)
 * - 서버리스라 인스턴스마다 메모리가 따로여서 공용 DB 표 `walk_call_usage`에 SQL 한 문장으로 센다.
 *   300 미만이면 1을 더하고(영향 행 1) 300이면 그대로 둔다(영향 행 0). 동시에 와도 DB가 행을 잠가 300을 넘지 않는다
 * - DB에는 IP를 두지 않고 요청자 키·날짜·호출 수만 둔다. 로그에도 IP를 남기지 않는다
 * - 막지 않는 경우(fail-open): DB·키·요청자 IP가 없거나 DB가 실패하면 통과시킨다. 공용 DB에 표를 넣기 전에
 *   새 코드가 배포되거나 DB가 잠깐 안 될 때 검색 전체가 막히지 않게 하려는 것이고, 그때는 카카오 한도가 마지막 방어선이다
 * - 막지 못하는 것: IP를 여러 개 바꿔 가며 부르는 요청자. 그때도 카카오 한도 초과는 503 `QUOTA_EXCEEDED`로 끝난다
 */
@Injectable()
export class WalkCallLimitService {
  private readonly logger = new Logger(WalkCallLimitService.name);
  private readonly key: Buffer | null;
  /** 이 인스턴스가 지난 날짜 행을 지운 한국 날짜. 날짜가 바뀐 뒤 처음 셀 때 한 번만 지운다 */
  private cleanedDay: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.key = deriveLimitKey(config.get<string>('FAVORITES_KEY'));
    if (!this.key) {
      this.logger.warn(
        'FAVORITES_KEY가 없거나 32바이트 base64가 아니어서 요청자별 도보 호출 한도를 세지 않습니다',
      );
    }
  }

  /**
   * 카카오 도보 경로를 한 번 부르기 직전에 요청자 몫을 하나 센다.
   *
   * @param requesterIp `requesterIp()`로 정리한 요청자. 없으면 세지 않는다
   * @throws ApiException 429 `RATE_LIMITED` — 그 요청자가 오늘 300건을 다 씀
   */
  async consume(requesterIp: string | null | undefined): Promise<void> {
    if (!this.prisma.configured || !this.key || !requesterIp) return;
    const day = toKstDate(new Date());
    const key = requesterKey(this.key, day, requesterIp);
    const cleanup = this.cleanedDay !== day;
    this.cleanedDay = day;

    // 지난 날짜 지우기만 실패해도 셈 결과는 쓰도록 둘을 따로 받는다
    const [counted, cleaned] = await Promise.allSettled([
      this.prisma.$executeRaw`
          INSERT INTO "walk_call_usage" ("requester_key", "day", "calls")
          VALUES (${key}, ${day}::date, 1)
          ON CONFLICT ("requester_key", "day") DO UPDATE SET "calls" = "walk_call_usage"."calls" + 1
          WHERE "walk_call_usage"."calls" < ${WALK_CALLS_PER_DAY}`,
      cleanup
        ? this.prisma
            .$executeRaw`DELETE FROM "walk_call_usage" WHERE "day" < ${day}::date`
        : Promise.resolve(0),
    ]);
    if (cleaned.status === 'rejected') {
      // 다음 호출에서 다시 지운다
      this.cleanedDay = undefined;
      this.logger.warn(
        `지난 날짜 요청자별 도보 호출 수를 지우지 못했습니다: ${dbErrorText(cleaned.reason)}`,
      );
    }
    if (counted.status === 'rejected') {
      this.logger.warn(
        `요청자별 도보 호출 수를 세지 못해 막지 않고 통과시킵니다: ${dbErrorText(counted.reason)}`,
      );
      return;
    }

    if (counted.value === 0) {
      this.logger.warn(
        `요청자 하루 도보 호출 한도(${WALK_CALLS_PER_DAY}건)에 걸림`,
      );
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        RATE_LIMITED_MESSAGE,
      );
    }
  }
}
