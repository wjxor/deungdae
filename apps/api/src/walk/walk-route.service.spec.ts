import {
  DAEJEON_STATION,
  WALK_OK,
  WOOSONG,
  walkFailed,
} from '../../test/fixtures/kakao-walk.js';
import { HttpStatus } from '@nestjs/common';
import { ApiException } from '../common/api-exception.js';
import type {
  KakaoWalkClient,
  KakaoWalkResponse,
} from './kakao-walk.client.js';
import type { RouteCacheService } from './route-cache.service.js';
import type { WalkCallLimitService } from './walk-call-limit.service.js';
import { WalkRouteService } from './walk-route.service.js';

/** 가짜 카카오와 메모리 캐시로 만든 WalkRouteService */
function setup(kakaoResponse: () => Promise<KakaoWalkResponse>) {
  const walk = vi.fn(kakaoResponse);
  const store = new Map<string, unknown>();
  const cache = {
    get: vi.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    put: vi.fn((entry: { key: string; response: unknown }) => {
      store.set(entry.key, entry.response);
      return Promise.resolve();
    }),
  };
  const limit = { consume: vi.fn((_ip?: string | null) => Promise.resolve()) };
  const service = new WalkRouteService(
    { walk } as unknown as KakaoWalkClient,
    cache as unknown as RouteCacheService,
    limit as unknown as WalkCallLimitService,
  );
  return { service, walk, cache, store, limit };
}

/** 요청자 한도를 넘겼을 때 WalkCallLimitService가 던지는 에러 */
const limited = () =>
  new ApiException(
    HttpStatus.TOO_MANY_REQUESTS,
    'RATE_LIMITED',
    '오늘 이 네트워크에서 새 경로를 많이 찾아 더 찾을 수 없어요',
  );

const ok = () => Promise.resolve(WALK_OK);

describe('WalkRouteService', () => {
  it('카카오에는 소수점 4자리로 반올림한 좌표를 보내고, 성공하면 캐시에 넣는다', async () => {
    const { service, walk, cache } = setup(ok);
    const route = await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');

    expect(route.path).toHaveLength(17);
    expect(walk).toHaveBeenCalledWith(
      { lat: 36.3323, lng: 127.4346 },
      { lat: 36.3371, lng: 127.4451 },
      'SHORTEST',
      [],
    );
    expect(cache.put).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'kakao',
        routeMode: 'SHORTEST',
        waypoints: [],
        response: WALK_OK,
        distanceM: 342,
        durationS: 335,
      }),
    );
  });

  it('경유지(A 보강)도 소수점 4자리로 반올림해 카카오와 캐시에 넘기고, 경유지가 다르면 따로 부른다', async () => {
    const { service, walk, cache } = setup(ok);
    const via = { lat: 36.334123, lng: 127.440234 };
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [via]);
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');

    expect(walk).toHaveBeenNthCalledWith(
      1,
      { lat: 36.3323, lng: 127.4346 },
      { lat: 36.3371, lng: 127.4451 },
      'SHORTEST',
      [{ lat: 36.3341, lng: 127.4402 }],
    );
    expect(walk).toHaveBeenCalledTimes(2);
    expect(cache.put).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ waypoints: [{ lat: 36.3341, lng: 127.4402 }] }),
    );
  });

  it('두 번째 같은 요청은 캐시로 답하고 카카오를 부르지 않는다 (10m 안 차이도 같은 요청)', async () => {
    const { service, walk } = setup(ok);
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    const nearby = { lat: 36.33231, lng: 127.43462 };
    const again = await service.find(nearby, WOOSONG, 'SHORTEST');
    expect(again.distanceM).toBe(342);
    expect(walk).toHaveBeenCalledOnce();
  });

  it('같은 요청이 동시에 오면 카카오를 한 번만 부른다', async () => {
    let resolveWalk!: (res: KakaoWalkResponse) => void;
    const { service, walk } = setup(
      () => new Promise((resolve) => (resolveWalk = resolve)),
    );
    const first = service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    const second = service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    // 캐시 조회(비동기)가 끝나 카카오 호출까지 가도록 기다린다
    await vi.waitFor(() => expect(walk).toHaveBeenCalled());
    resolveWalk(WALK_OK);

    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(walk).toHaveBeenCalledOnce();
  });

  it('route_mode가 다르면 따로 부른다', async () => {
    const { service, walk } = setup(ok);
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    await service.find(DAEJEON_STATION, WOOSONG, 'BROAD_FIRST');
    expect(walk).toHaveBeenCalledTimes(2);
  });

  it('경로를 못 찾으면 에러 코드로 던지고 캐시하지 않는다. 다음 요청은 다시 부른다', async () => {
    const { service, walk, cache } = setup(() =>
      Promise.resolve(walkFailed('START_LINK_NOT_FOUND')),
    );
    for (let i = 0; i < 2; i++) {
      const e = await service
        .find(DAEJEON_STATION, WOOSONG, 'SHORTEST')
        .catch((err: unknown) => err);
      expect(e).toBeInstanceOf(ApiException);
      expect((e as ApiException).getResponse()).toMatchObject({
        error: { code: 'ORIGIN_UNREACHABLE' },
      });
    }
    expect(cache.put).not.toHaveBeenCalled();
    expect(walk).toHaveBeenCalledTimes(2);
  });

  it('반올림하면 같은 점이면 카카오를 부르지 않고 400 INVALID_INPUT', async () => {
    const { service, walk } = setup(ok);
    const e = await service
      .find(DAEJEON_STATION, { lat: 36.33231, lng: 127.43462 }, 'SHORTEST')
      .catch((err: unknown) => err);
    expect((e as ApiException).getStatus()).toBe(400);
    expect(walk).not.toHaveBeenCalled();
  });

  it('캐시에 든 응답 형식이 틀리면 버리고 카카오를 다시 부른다', async () => {
    const { service, walk, store } = setup(ok);
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    const [key] = store.keys();
    store.set(key, { status: 'OK', route: { legs: 'broken' } });

    const route = await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST');
    expect(route.path).toHaveLength(17);
    expect(walk).toHaveBeenCalledTimes(2);
  });

  it('캐시에 없으면 카카오를 부르기 전에 요청자 IP로 한도를 센다', async () => {
    const { service, walk, limit } = setup(ok);
    await service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '203.0.113.7');

    expect(limit.consume).toHaveBeenCalledWith('203.0.113.7');
    expect(limit.consume.mock.invocationCallOrder[0]).toBeLessThan(
      walk.mock.invocationCallOrder[0],
    );
  });

  it('한도를 넘기면 카카오를 부르지 않고 429를 그대로 던진다', async () => {
    const { service, walk, limit } = setup(ok);
    limit.consume.mockRejectedValue(limited());

    const e = await service
      .find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '203.0.113.7')
      .catch((err: unknown) => err);
    expect((e as ApiException).getStatus()).toBe(429);
    expect((e as ApiException).getResponse()).toMatchObject({
      error: { code: 'RATE_LIMITED' },
    });
    expect(walk).not.toHaveBeenCalled();
  });

  it('캐시에 있으면 한도를 세지 않는다 — 한도에 걸린 요청자도 이미 찾은 경로는 받는다', async () => {
    const { service, walk, limit } = setup(ok);
    await service.find(
      DAEJEON_STATION,
      WOOSONG,
      'SHORTEST',
      [],
      '198.51.100.2',
    );
    limit.consume.mockRejectedValue(limited());

    const route = await service.find(
      DAEJEON_STATION,
      WOOSONG,
      'SHORTEST',
      [],
      '203.0.113.7',
    );
    expect(route.path).toHaveLength(17);
    expect(limit.consume).toHaveBeenCalledTimes(1);
    expect(walk).toHaveBeenCalledTimes(1);
  });

  it('같은 경로를 함께 기다린 다른 요청자는 앞 요청자의 하루 한도(429)를 대신 받지 않는다', async () => {
    const { service, walk, limit } = setup(ok);
    limit.consume.mockImplementation((ip?: string | null) =>
      ip === '203.0.113.7' ? Promise.reject(limited()) : Promise.resolve(),
    );
    const [a, b] = await Promise.allSettled([
      service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '203.0.113.7'),
      service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '198.51.100.9'),
    ]);
    expect(a).toMatchObject({ status: 'rejected', reason: { status: 429 } });
    expect(b.status).toBe('fulfilled');
    expect(limit.consume).toHaveBeenCalledWith('198.51.100.9');
    expect(walk).toHaveBeenCalledTimes(1);
  });

  it('한도에 걸린 호출을 함께 기다린 요청자가 여럿이면 다시 부를 때도 카카오는 한 번만 부른다', async () => {
    const { service, walk, limit } = setup(ok);
    limit.consume.mockImplementation((ip?: string | null) =>
      ip === '203.0.113.7' ? Promise.reject(limited()) : Promise.resolve(),
    );
    const results = await Promise.allSettled([
      service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '203.0.113.7'),
      service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '198.51.100.9'),
      service.find(DAEJEON_STATION, WOOSONG, 'SHORTEST', [], '198.51.100.10'),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'rejected',
      'fulfilled',
      'fulfilled',
    ]);
    expect(walk).toHaveBeenCalledTimes(1);
  });
});
