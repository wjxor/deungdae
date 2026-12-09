import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { LatLng } from '../../../../shared/types.js';
import { ApiException, invalidInput } from '../common/api-exception.js';
import {
  KakaoWalkClient,
  type KakaoRouteMode,
  type KakaoWalkResponse,
} from './kakao-walk.client.js';
import { toWalkRoute, type WalkRoute } from './kakao-walk.convert.js';
import {
  RouteCacheService,
  roundLatLng,
  routeCacheKey,
} from './route-cache.service.js';
import { WalkCallLimitService } from './walk-call-limit.service.js';

const PROVIDER = 'kakao';

/**
 * 도보 경로 하나를 찾는다 (FR-004·006). 같은 요청은 카카오를 한 번만 부른다.
 * - 좌표를 소수점 4자리로 반올림해 캐시 키와 카카오 호출에 같이 쓴다
 * - DB 캐시(`route_cache`, 24시간)에 있으면 카카오를 부르지 않는다. 한도를 넘긴 날에도 캐시에 있는 요청은 답한다
 * - 캐시에 없어 카카오를 부를 때만 요청자 몫을 센다 (`WalkCallLimitService`, 하루 300건). 캐시에 있는 요청은 세지도 막지도 않는다
 * - 같은 요청이 동시에 오면 먼저 온 호출 하나를 같이 기다린다 (서버 한 대 안에서). 같이 기다린 요청자는 세지 않는다
 */
@Injectable()
export class WalkRouteService {
  private readonly logger = new Logger(WalkRouteService.name);

  /** 진행 중인 호출. 캐시 키 → 결과 */
  private readonly inFlight = new Map<string, Promise<WalkRoute>>();

  constructor(
    private readonly kakao: KakaoWalkClient,
    private readonly cache: RouteCacheService,
    private readonly limit: WalkCallLimitService,
  ) {}

  /**
   * 출발 → (경유지 →) 도착 도보 경로. 실패는 API.md 에러 코드(ApiException)로 던진다.
   * 경유지(A 보강)도 소수점 4자리로 반올림해 캐시 키와 카카오 호출에 같이 쓴다
   *
   * @param requesterIp `requesterIp()`로 정리한 요청자. 카카오를 부를 때 하루 한도를 센다 (없으면 세지 않음)
   * @throws ApiException 429 `RATE_LIMITED` — 캐시에 없는데 그 요청자가 오늘 300건을 다 씀.
   *   같은 경로를 먼저 부른 다른 요청자가 한도에 걸린 것이면 이 요청자 몫으로 다시 부른다
   */
  find(
    origin: LatLng,
    destination: LatLng,
    routeMode: KakaoRouteMode,
    waypoints: readonly LatLng[] = [],
    requesterIp?: string | null,
  ): Promise<WalkRoute> {
    const start = roundLatLng(origin);
    const end = roundLatLng(destination);
    const vias = waypoints.map(roundLatLng);
    if (start.lat === end.lat && start.lng === end.lng) {
      // 카카오도 SAME_POINT로 답하지만 한도를 쓰지 않게 먼저 거른다
      return Promise.reject(invalidInput('출발지와 도착지가 같아요'));
    }

    const key = routeCacheKey({
      provider: PROVIDER,
      routeMode,
      origin: start,
      destination: end,
      waypoints: vias,
    });
    const pending = this.inFlight.get(key);
    if (pending) {
      // 함께 기다린 호출이 앞 요청자의 하루 한도(429)에 걸렸으면 남의 429를 받지 않게 이 요청자 몫으로 다시 부른다.
      // find를 다시 거쳐서 다시 부르는 요청끼리도 호출 하나를 같이 기다린다
      return pending.catch((e: unknown) => {
        if (!isRateLimited(e)) throw e;
        return this.find(start, end, routeMode, vias, requesterIp);
      });
    }

    const loading = this.load(
      key,
      start,
      end,
      routeMode,
      vias,
      requesterIp,
    ).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, loading);
    return loading;
  }

  /** 캐시에서 찾고, 없으면 요청자 몫을 센 뒤 카카오를 불러 성공한 응답만 캐시에 넣는다 */
  private async load(
    key: string,
    origin: LatLng,
    destination: LatLng,
    routeMode: KakaoRouteMode,
    waypoints: LatLng[],
    requesterIp: string | null | undefined,
  ): Promise<WalkRoute> {
    const cached = await this.cache.get(key);
    if (cached) {
      try {
        return toWalkRoute(cached as KakaoWalkResponse);
      } catch {
        // 저장된 응답 형식이 틀리면 버리고 다시 부른다 (OK 응답만 저장하므로 보통은 없음)
        this.logger.warn('경로 캐시 응답 형식이 맞지 않아 다시 부릅니다');
      }
    }

    // 한도를 넘겼으면 429를 던져 카카오를 부르지 않는다
    await this.limit.consume(requesterIp);
    const res = await this.kakao.walk(
      origin,
      destination,
      routeMode,
      waypoints,
    );
    // OK가 아니면 여기서 에러로 던지고 캐시하지 않는다
    const route = toWalkRoute(res);
    await this.cache.put({
      key,
      provider: PROVIDER,
      routeMode,
      waypoints,
      response: res,
      distanceM: route.distanceM,
      durationS: route.durationS,
    });
    return route;
  }
}

/** 요청자 하루 한도(429 `RATE_LIMITED`)에 걸린 에러인지 */
function isRateLimited(e: unknown): boolean {
  return (
    e instanceof ApiException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS
  );
}
