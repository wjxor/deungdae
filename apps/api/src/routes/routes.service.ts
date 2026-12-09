import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type {
  FacilityCounts,
  Route,
  RouteSearchRequest,
  RouteSearchResponse,
  RouteType,
  Segment,
} from '../../../../shared/types.js';
import { ApiException } from '../common/api-exception.js';
import { isInDaejeonRect } from '../common/daejeon.js';
import type { KakaoRouteMode } from '../walk/kakao-walk.client.js';
import type { WalkRoute } from '../walk/kakao-walk.convert.js';
import { WalkRouteService } from '../walk/walk-route.service.js';
import {
  pickSafe,
  toRouteScore,
  toSafetyLevel,
  toSegmentScore,
} from './safety.js';
import { SafetyScoreService } from './safety-score.service.js';
import { splitPath } from './segments.js';
import {
  MAX_RETRACE_M,
  pickWaypoints,
  retraceM,
  routeOverlap,
  shouldAugment,
} from './waypoints.js';

/**
 * 안심경로 후보로 더 부르는 카카오 `route_mode`. 편안한 길(`ACCESSIBLE`)은 귀갓길 60쌍 중 최단·넓은 길 우선 둘 다와
 * 다른 길인 쌍이 8쌍뿐이고, 빼도 고르는 결과가 같아서 부르지 않는다 (docs/safety-score-experiment.md). 검색 1회에 도보 API 2건
 */
const SAFE_CANDIDATE_MODES: readonly KakaoRouteMode[] = ['BROAD_FIRST'];

/** 구간 점수까지 매긴 후보 경로 */
type ScoredRoute = {
  walk: WalkRoute;
  distanceM: number;
  safetyScore: number;
  segments: Segment[];
  facilityCounts: FacilityCounts;
};

/**
 * 경로 검색 (API.md 3장, FR-004·006·007). 안심경로는 B안 — 카카오 `route_mode` 후보를 구간별 안전점수로 비교한다.
 * 1. 최단(`SHORTEST`)과 넓은 길 우선(`BROAD_FIRST`)을 함께 부른다
 * 2. 후보마다 약 50m 구간으로 나눠 반경 30m 안 시설로 점수를 매긴다. 제보가 쌓인 구간은 감점한다 (FR-010)
 * 3. 후보끼리 겹치거나 점수가 낮으면 안심시설 밀집 지점을 경유지로 넣은 후보를 더한다 (A 보강, `augment`)
 * 4. 최단보다 5점 이상 높고 30% 넘게 돌아가지 않는 후보가 있으면 안심경로, 없으면 최단경로가 곧 안심경로(`sameRoute`)
 */
@Injectable()
export class RoutesService {
  private readonly logger = new Logger(RoutesService.name);

  constructor(
    private readonly walk: WalkRouteService,
    private readonly scores: SafetyScoreService,
  ) {}

  /**
   * 출발 → 도착 최단·안심 경로. `mode`는 추천(`recommended`)만 바꾼다
   *
   * @param requesterIp `requesterIp()`로 정리한 요청자. 카카오를 부를 때마다 하루 한도를 센다 (`WalkRouteService.find`)
   */
  async search(
    req: RouteSearchRequest,
    requesterIp?: string | null,
  ): Promise<RouteSearchResponse> {
    if (!isInDaejeonRect(req.origin) || !isInDaejeonRect(req.destination)) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'OUT_OF_AREA',
        '대전에서만 쓸 수 있어요. 출발지와 도착지를 대전 안에서 골라 주세요',
      );
    }

    const walks = await this.findCandidates(req, requesterIp);
    const [shortest, ...others] = await this.score(walks);
    const augmented = await this.augment(req, shortest, others, requesterIp);
    const safe = pickSafe(shortest, [...others, ...augmented]);
    return {
      recommended: req.mode === 'night' ? 'safe' : 'shortest',
      routes: [toRoute('shortest', shortest), toRoute('safe', safe)],
      sameRoute: safe === shortest,
    };
  }

  /**
   * 최단경로와 안심경로 후보를 함께 부른다 (첫 번째가 최단). 최단경로가 실패하면 그 에러를 그대로 던진다.
   * 후보만 못 찾았으면(4xx) 그 후보를 빼고, 한도 초과(요청자 한도 429 포함)·카카오 장애(5xx)는 최단경로만 보여 주지 않고 에러로 알린다
   */
  private async findCandidates(
    req: RouteSearchRequest,
    requesterIp: string | null | undefined,
  ): Promise<WalkRoute[]> {
    const [shortest, ...others] = await Promise.allSettled([
      this.walk.find(req.origin, req.destination, 'SHORTEST', [], requesterIp),
      ...SAFE_CANDIDATE_MODES.map((mode) =>
        this.walk.find(req.origin, req.destination, mode, [], requesterIp),
      ),
    ]);
    if (shortest.status === 'rejected') throw shortest.reason;

    const found = [shortest.value];
    for (const result of others) {
      if (result.status === 'fulfilled') found.push(result.value);
      else if (!isClientError(result.reason)) throw result.reason;
    }
    return found;
  }

  /**
   * A 보강 (FR-006, 2026-11-23 PR #93 — 승민 안). 최단·큰길이 거의 같은 길이거나 둘 중 높은 점수도 기준보다 낮으면,
   * 기준 경로(최단·큰길)마다 근처 안심시설 밀집 지점 1~3개를 경유지로 넣은 경로를 같은 `route_mode`로 더 부른다.
   * 카카오는 검색당 최대 2건 더 쓴다(최대 4건). 왔던 길을 되돌아가는 경유지 경로는 뺀다.
   * 보강은 덤이라, 경유지 조회·카카오(요청자 한도 429 포함)·점수 중 무엇이 실패해도 검색은 실패시키지 않고 B안 후보로만 고른다 (2026-11-24 상협).
   * 조건 숫자는 2026-11-24 정했고(PR #101), 경유지를 고르는 나머지 값은 실험 값 그대로다 (`waypoints.ts`)
   */
  private async augment(
    req: RouteSearchRequest,
    shortest: ScoredRoute,
    others: ScoredRoute[],
    requesterIp: string | null | undefined,
  ): Promise<ScoredRoute[]> {
    const broad = others[0];
    const overlap = broad
      ? routeOverlap(shortest.walk.path, broad.walk.path)
      : 1;
    const best = Math.max(
      shortest.safetyScore,
      ...others.map((r) => r.safetyScore),
    );
    if (!shouldAugment(overlap, best)) return [];

    try {
      const bases: { route: ScoredRoute; mode: KakaoRouteMode }[] = [
        { route: shortest, mode: 'SHORTEST' },
        ...(broad ? [{ route: broad, mode: 'BROAD_FIRST' as const }] : []),
      ];
      const corridorPaths = bases.map((b) => b.route.walk.path);
      const picked = await Promise.all(
        bases.map(async (b) => {
          const candidates = await this.scores.waypointCandidates({
            corridorPaths,
            basePath: b.route.walk.path,
            origin: req.origin,
            destination: req.destination,
          });
          const waypoints = pickWaypoints(
            candidates,
            b.route.walk.path,
            req.origin,
            req.destination,
            shortest.distanceM,
          );
          return { mode: b.mode, waypoints };
        }),
      );
      const targets = picked.filter((t) => t.waypoints.length > 0);
      if (targets.length === 0) return [];

      const results = await Promise.allSettled(
        targets.map((t) =>
          this.walk.find(
            req.origin,
            req.destination,
            t.mode,
            t.waypoints,
            requesterIp,
          ),
        ),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        this.logger.warn(
          `A 보강 경유지 경로 ${failed.length}건 실패: ${failed.map((r) => errorCode(r.reason)).join(', ')}`,
        );
      }
      const walks = results
        .filter((r) => r.status === 'fulfilled')
        .map((r) => r.value)
        .filter((w) => retraceM(w.path) < MAX_RETRACE_M);
      return walks.length > 0 ? await this.score(walks) : [];
    } catch (e) {
      this.logger.warn(`A 보강을 건너뜀 (B안 후보로 고름): ${errorCode(e)}`);
      return [];
    }
  }

  /**
   * 후보마다 구간을 나누고, 모든 구간의 원점수를 한 번에 받아 점수를 매긴다.
   * 펼침용 시설 개수는 같은 구간을 후보별로 묶어 후보마다 세고(구간 개수의 합이 아님), 점수 쿼리와 동시에 돌린다.
   * 둘 중 하나라도 실패하면 502
   */
  private async score(walks: WalkRoute[]): Promise<ScoredRoute[]> {
    const pieces = walks.map((w) => splitPath(w.path));
    const [raws, counts] = await Promise.all([
      this.scores.rawScores(pieces.flat().map((piece) => piece.path)),
      this.scores.facilityCounts(
        pieces.map((route) => route.map((piece) => piece.path)),
      ),
    ]);

    let next = 0;
    return walks.map((walk, k) => {
      const segments = pieces[k].map((piece) => {
        const safetyScore = toSegmentScore(raws[next++]);
        return { ...piece, safetyScore, level: toSafetyLevel(safetyScore) };
      });
      return {
        walk,
        distanceM: walk.distanceM,
        safetyScore: toRouteScore(segments),
        segments,
        facilityCounts: counts[k],
      };
    });
  }
}

/** 로그용 에러 이름 — ApiException은 code, 그 밖은 이름만 (좌표가 든 메시지를 남기지 않으려고) */
function errorCode(e: unknown): string {
  if (e instanceof ApiException) {
    const body = e.getResponse() as { error?: { code?: string } };
    return body.error?.code ?? String(e.getStatus());
  }
  return e instanceof Error ? e.name : 'unknown';
}

/**
 * 그 후보로는 경로를 못 찾았는지 (4xx ApiException). 요청자 한도(429)는 빼서 에러로 알린다 —
 * 경로가 없는 게 아니라 더 부르지 못한 것이라 최단경로를 "같은 길"로 보여 주면 틀린 안내가 된다
 */
function isClientError(e: unknown): boolean {
  return (
    e instanceof ApiException &&
    e.getStatus() < 500 &&
    e.getStatus() !== HttpStatus.TOO_MANY_REQUESTS
  );
}

/** 점수를 매긴 후보를 응답의 `Route`로. 경로 등급도 구간과 같은 기준이라 화면이 기준값을 따로 두지 않는다 */
function toRoute(type: RouteType, route: ScoredRoute): Route {
  return {
    type,
    distanceM: route.walk.distanceM,
    durationS: route.walk.durationS,
    safetyScore: route.safetyScore,
    level: toSafetyLevel(route.safetyScore),
    path: route.walk.path,
    segments: route.segments,
    facilityCounts: route.facilityCounts,
  };
}
