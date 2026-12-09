import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { ApiException } from '../common/api-exception.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  RATE_LIMITED_MESSAGE,
  WalkCallLimitService,
  deriveLimitKey,
  requesterKey,
} from './walk-call-limit.service.js';

const KEY = randomBytes(32).toString('base64');

/** `$executeRaw`만 가짜로 둔 PrismaService와 그 서비스 */
function setup(
  env: Record<string, string | undefined> = { FAVORITES_KEY: KEY },
  configured = true,
) {
  const executeRaw = vi.fn(
    (_strings: TemplateStringsArray, ..._values: unknown[]) =>
      Promise.resolve(1),
  );
  const prisma = { configured, $executeRaw: executeRaw };
  const config = {
    get: (name: string) => env[name],
  } as unknown as ConfigService;
  const service = new WalkCallLimitService(
    prisma as unknown as PrismaService,
    config,
  );
  /** `$executeRaw` 호출을 SQL 문장과 값으로 나눈다 */
  const calls = () =>
    executeRaw.mock.calls.map(([strings, ...values]) => ({
      sql: strings.join('?'),
      values,
    }));
  const insertCalls = () => calls().filter((c) => c.sql.includes('INSERT'));
  const deleteCalls = () => calls().filter((c) => c.sql.includes('DELETE'));
  return { service, executeRaw, insertCalls, deleteCalls };
}

/** 프로미스가 던진 에러의 HTTP 상태·code·message */
async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiException);
    const body = (e as ApiException).getResponse() as {
      error: { code: string; message: string };
    };
    return {
      status: (e as ApiException).getStatus(),
      code: body.error.code,
      message: body.error.message,
    };
  }
  throw new Error('에러가 나지 않았다');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T03:00:00Z')); // 한국 12/9 12:00
});

afterEach(() => {
  vi.useRealTimers();
});

describe('requesterKey', () => {
  const key = Buffer.alloc(32, 7);

  it('같은 IP라도 날짜가 바뀌면 키가 바뀐다', () => {
    expect(requesterKey(key, '2026-12-09', '203.0.113.7')).not.toBe(
      requesterKey(key, '2026-12-10', '203.0.113.7'),
    );
  });

  it('HMAC-SHA256 hex이고 IP가 그대로 들어가지 않는다', () => {
    const value = requesterKey(key, '2026-12-09', '203.0.113.7');
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(value).toBe(requesterKey(key, '2026-12-09', '203.0.113.7'));
  });
});

describe('deriveLimitKey', () => {
  it('32바이트 base64가 아니면 null', () => {
    expect(deriveLimitKey(undefined)).toBeNull();
    expect(deriveLimitKey('c2hvcnQ=')).toBeNull();
    expect(deriveLimitKey(KEY)).toHaveLength(32);
  });
});

describe('WalkCallLimitService.consume', () => {
  it('한도 안이면 통과하고, 요청자 키·한국 날짜·300을 넘긴다', async () => {
    const { service, insertCalls } = setup();
    await expect(service.consume('203.0.113.7')).resolves.toBeUndefined();
    const [insert] = insertCalls();
    expect(insert.values[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(insert.values).toContain('2026-12-09');
    expect(insert.values).toContain(300);
    expect(JSON.stringify(insert.values)).not.toContain('203.0.113.7');
  });

  it('300건을 다 쓰면 429 RATE_LIMITED', async () => {
    const { service, executeRaw } = setup();
    // INSERT가 WHERE calls < 300에 막혀 영향 행이 0
    executeRaw.mockResolvedValue(0);
    expect(await errorOf(service.consume('203.0.113.7'))).toEqual({
      status: 429,
      code: 'RATE_LIMITED',
      message: RATE_LIMITED_MESSAGE,
    });
  });

  it('한국 날짜로 처음 셀 때만 지난 날짜 행을 지운다', async () => {
    const { service, insertCalls, deleteCalls } = setup();
    await service.consume('203.0.113.7');
    await service.consume('198.51.100.2');
    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0].values).toEqual(['2026-12-09']);

    vi.setSystemTime(new Date('2026-12-09T15:00:00Z')); // 한국 12/10 00:00
    await service.consume('203.0.113.7');
    expect(deleteCalls()).toHaveLength(2);
    expect(deleteCalls()[1].values).toEqual(['2026-12-10']);
    expect(insertCalls().at(-1)?.values).toContain('2026-12-10');
    // 같은 IP라도 날짜가 바뀌면 다른 요청자 키로 센다
    expect(insertCalls()[0].values[0]).not.toBe(
      insertCalls().at(-1)?.values[0],
    );
  });

  it('지난 날짜 행 지우기만 실패해도 셈 결과는 그대로 쓴다 (한도를 넘겼으면 429)', async () => {
    const { service, executeRaw } = setup();
    executeRaw.mockImplementation((strings: TemplateStringsArray) =>
      strings.join('?').includes('DELETE')
        ? Promise.reject(new Error('lock timeout'))
        : Promise.resolve(0),
    );
    expect((await errorOf(service.consume('203.0.113.7'))).status).toBe(429);
  });

  it('지난 날짜 행 지우기가 실패하면 다음 셈에서 다시 지운다', async () => {
    const { service, executeRaw, deleteCalls } = setup();
    executeRaw.mockImplementationOnce(() => Promise.resolve(1));
    executeRaw.mockImplementationOnce(() =>
      Promise.reject(new Error('lock timeout')),
    );
    await service.consume('203.0.113.7');
    await service.consume('203.0.113.7');
    expect(deleteCalls()).toHaveLength(2);
  });

  it('DB가 실패하면 막지 않는다 (표를 넣기 전 배포 포함)', async () => {
    const { service, executeRaw } = setup();
    executeRaw.mockRejectedValue(
      Object.assign(new Error('relation "walk_call_usage" does not exist'), {
        code: 'P2010',
      }),
    );
    await expect(service.consume('203.0.113.7')).resolves.toBeUndefined();
  });

  it('DATABASE_URL이 없으면 DB를 부르지 않고 통과', async () => {
    const { service, executeRaw } = setup({ FAVORITES_KEY: KEY }, false);
    await expect(service.consume('203.0.113.7')).resolves.toBeUndefined();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it.each([undefined, 'c2hvcnQ='])(
    'FAVORITES_KEY가 %j면 막지 않는다',
    async (raw) => {
      const { service, executeRaw } = setup({ FAVORITES_KEY: raw });
      await expect(service.consume('203.0.113.7')).resolves.toBeUndefined();
      expect(executeRaw).not.toHaveBeenCalled();
    },
  );

  it('요청자 IP를 모르면 막지 않는다', async () => {
    const { service, executeRaw } = setup();
    await expect(service.consume(null)).resolves.toBeUndefined();
    expect(executeRaw).not.toHaveBeenCalled();
  });
});
