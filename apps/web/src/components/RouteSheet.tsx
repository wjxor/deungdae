import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { FacilityType, Route, RouteType } from '../../../../shared/types'
import { FACILITY_TYPES } from '../lib/facilityIcon'
import {
  LEVEL_LABEL,
  LEVEL_ORDER,
  LIGHTS_COMPARE_LABEL,
  ROUTE_NAME,
  compareSentence,
  formatDistance,
  formatDuration,
  levelMeters,
  levelRuns,
  levelShares,
  lightsCompare,
  routeDiff,
  signedDistance,
  signedDuration,
  signedScore,
} from '../lib/routeSummary'

type Props = {
  routes: Record<RouteType, Route>
  selected: RouteType
  sameRoute: boolean // 안심경로가 최단경로와 같으면 비교할 것이 없다
  onSelect: (type: RouteType) => void
  onStart: () => void // 고른 경로를 따라가는 이동 중 화면으로
}

// 시트의 세 단계. 접힘은 지도를 가장 많이 남기고, 펼침은 자세한 구성까지 보여 준다
type Snap = 'peek' | 'half' | 'full'

const ORDER: Snap[] = ['peek', 'half', 'full']
const DRAG_PX = 40 // 이만큼 끌면 한 단계 움직인다
const TAP_PX = 8 // 이보다 덜 움직이면 누른 것으로 본다

const TYPES: RouteType[] = ['shortest', 'safe']

// 서버가 경로 주변 시설(route.facilityCounts)을 세는 반경. 안전점수와 같은 30m다 (API.md 3장)
const NEAR_M = 30

// 경로 주변 시설 이름. 지구대 데이터에는 파출소도 들어 있다.
// 개수는 모두 "곳"으로 센다 — 서버가 종류별로 같은 좌표를 한 곳으로 센다 (CCTV·안심벨 지점 규칙)
const FACILITY_NAME: Record<FacilityType, string> = {
  cctv: 'CCTV',
  emergency_bell: '안심벨',
  police: '지구대·파출소',
}

// 구간 색 띠. 길이는 경로 거리에 비례하고, 색은 안전도가 바뀌는 곳에서만 나뉜다 (FR-008)
function Ribbon({ route, longest, large = false }: { route: Route; longest: number; large?: boolean }) {
  return (
    <span className={`rs-ribbon${large ? ' large' : ''}`} style={{ width: `${(route.distanceM / longest) * 100}%` }} aria-hidden="true">
      {levelRuns(route).map((run, i) => (
        <i key={i} className={run.level} style={{ flex: run.meters }} />
      ))}
    </span>
  )
}

// 안전·주의·위험 거리 구성. 띠로는 비율만 보이니 거리와 퍼센트를 글자로 함께 적는다
function LevelTable({ route }: { route: Route }) {
  const meters = levelMeters(route)
  const shares = levelShares(route)
  return (
    <div className="rs-lvt">
      {LEVEL_ORDER.map((level) => (
        <div key={level}>
          <span>{LEVEL_LABEL[level]}</span>
          <span className="bar" aria-hidden="true">
            <i className={level} style={{ width: `${shares[level]}%` }} />
          </span>
          <span className="v">
            <b>{formatDistance(meters[level])}</b> {shares[level]}%
          </span>
        </div>
      ))}
    </div>
  )
}

// S3 경로 비교 바텀시트 (FR-007). 접힘·중간·펼침 세 단계이고, 손잡이를 끌거나 누르면 단계가 바뀐다.
// 시트 높이가 바뀌면 지도 크기도 바뀌므로, RouteLayer가 크기 변화를 보고 경로를 다시 맞춘다.
export default function RouteSheet({ routes, selected, sameRoute, onSelect, onStart }: Props) {
  const [snap, setSnap] = useState<Snap>('half')
  const [dy, setDy] = useState(0) // 끄는 동안 시트가 손가락을 따라가는 거리
  const startY = useRef<number | null>(null)

  const route = routes[sameRoute ? 'safe' : selected] // 같은 경로면 어느 쪽이든 내용이 같다
  const longest = Math.max(routes.shortest.distanceM, routes.safe.distanceM)
  const sentence = sameRoute ? null : compareSentence(routes.shortest, routes.safe)
  const diff = routeDiff(routes.shortest, routes.safe)
  const index = ORDER.indexOf(snap)

  const near = route.facilityCounts
  // CCTV·안심벨·지구대는 개수로 보여 준다. 개수가 0인 종류는 줄을 빼고, 가로등·보안등은 개수 대신 두 경로를 견준 말로 알린다 (PR #104)
  const nearTypes = FACILITY_TYPES.filter((type) => near[type] > 0)
  const lights = sameRoute ? null : lightsCompare(routes.shortest, routes.safe)

  const cycle = () => setSnap(ORDER[(index + 1) % ORDER.length])
  const step = (delta: number) => setSnap(ORDER[Math.min(ORDER.length - 1, Math.max(0, index + delta))])

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    startY.current = e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (startY.current === null) return
    // 지도 쪽으로 너무 멀리 끌려 올라가지 않게 위쪽은 짧게 막는다
    setDy(Math.max(-DRAG_PX, e.clientY - startY.current))
  }
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (startY.current === null) return
    const moved = e.clientY - startY.current
    startY.current = null
    setDy(0)
    if (Math.abs(moved) < TAP_PX) cycle()
    else if (moved <= -DRAG_PX) step(1)
    else if (moved >= DRAG_PX) step(-1)
  }
  const onPointerCancel = () => {
    startY.current = null
    setDy(0)
  }
  // 키보드로는 누르는 것과 같이 한 단계씩 돌린다. 포인터 입력은 위에서 따로 처리해서 click은 쓰지 않는다
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    cycle()
  }

  const rowButton = (type: RouteType) => {
    const r = routes[type]
    return (
      <button key={type} type="button" className="rs-row" role="radio" aria-checked={selected === type} onClick={() => onSelect(type)}>
        <i className="rd" aria-hidden="true" />
        <span className="nm">{ROUTE_NAME[type]}</span>
        <span className="tm">{formatDuration(r.durationS)}</span>
        <span className="sc" data-level={r.level}>
          {r.safetyScore}
        </span>
        <span className="mt">{formatDistance(r.distanceM)} · 안전 구간 {levelShares(r).safe}%</span>
        <Ribbon route={r} longest={longest} />
      </button>
    )
  }

  // 행의 시간·점수 열 위에 붙는 머리글. 같은 경로일 때는 선택 표시 열이 없다
  const colHead = (isStatic: boolean) => (
    <div className={`rs-colh${isStatic ? ' static' : ''}`} aria-hidden="true">
      {!isStatic && <span />}
      <span />
      <span>소요 시간</span>
      <span>안전점수</span>
    </div>
  )

  const legend = (
    <p className="legend">
      {LEVEL_ORDER.map((level) => (
        <span key={level} className={level}>
          {LEVEL_LABEL[level]}
        </span>
      ))}
    </p>
  )

  return (
    <section
      className="sheet rs"
      data-snap={snap}
      aria-label="경로 비교"
      style={dy ? { transform: `translateY(${dy}px)` } : undefined}
    >
      <button
        type="button"
        className="rs-grab"
        aria-expanded={snap !== 'peek'}
        aria-label={snap === 'full' ? '경로 정보 접기' : '경로 정보 펼치기'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
      >
        <i />
      </button>

      {snap === 'peek' && (
        <>
          {sameRoute ? (
            <p className="rs-title">최단경로 = 안심경로</p>
          ) : (
            <div className="rs-tabs" role="tablist" aria-label="경로 선택">
              {TYPES.map((type) => (
                <button key={type} type="button" role="tab" aria-selected={selected === type} onClick={() => onSelect(type)}>
                  {ROUTE_NAME[type]}
                </button>
              ))}
            </div>
          )}
          <div className="rs-big2">
            <div>
              <small>소요 시간</small>
              <b>{formatDuration(route.durationS)}</b>
            </div>
            <div>
              <small>안전점수</small>
              <b className="sc" data-level={route.level}>
                {route.safetyScore}
                <span>/100 {LEVEL_LABEL[route.level]}</span>
              </b>
              <small className="share">안전 구간 {levelShares(route).safe}%</small>
            </div>
          </div>
          <Ribbon route={route} longest={longest} large />
        </>
      )}

      {snap !== 'peek' && (
        <>
          {sameRoute ? (
            <p className="same" role="status">
              <b>최단경로와 안심경로가 일치해요.</b>
              더 안전하게 돌아갈 만한 길이 없어서 가장 짧은 길로 안내해요.
            </p>
          ) : (
            <div className="rs-sum" role="group" aria-label={sentence ?? '두 경로의 차이'}>
              <div>
                <b>{signedDistance(diff.extraM)}</b>
                <small>거리</small>
              </div>
              <div>
                <b>{signedDuration(diff.extraMin)}</b>
                <small>소요 시간</small>
              </div>
              <div>
                <b>{signedScore(diff.scoreGain)}</b>
                <small>안전점수</small>
              </div>
            </div>
          )}

          {sameRoute ? (
            <>
              {colHead(true)}
              <div className="rs-rows">
                <div className="rs-row static">
                  <span className="nm">최단경로 = 안심경로</span>
                  <span className="tm">{formatDuration(route.durationS)}</span>
                  <span className="sc" data-level={route.level}>
                    {route.safetyScore}
                  </span>
                  <span className="mt">{formatDistance(route.distanceM)} · 안전 구간 {levelShares(route).safe}%</span>
                  <Ribbon route={route} longest={longest} />
                </div>
              </div>
            </>
          ) : (
            <>
              {colHead(false)}
              <div className="rs-rows" role="radiogroup" aria-label="경로 선택">
                {TYPES.map(rowButton)}
              </div>
            </>
          )}

          {legend}
        </>
      )}

      {snap === 'full' && (
        <>
          {(nearTypes.length > 0 || lights) && (
            <div className="rs-sec">
              <h3>
                경로 주변 안심시설<small>경로에서 {NEAR_M}m 안</small>
              </h3>
              <ul className="rs-fac">
                {nearTypes.map((type) => (
                  <li key={type}>
                    <i className={`fdot ${type}`} aria-hidden="true" />
                    <span>{FACILITY_NAME[type]}</span>
                    <b>{near[type]}곳</b>
                  </li>
                ))}
                {lights && (
                  <li className="cmp">
                    <span>
                      가로등·보안등<small>안심경로가 최단경로보다 (100m당)</small>
                    </span>
                    <b>{LIGHTS_COMPARE_LABEL[lights]}</b>
                  </li>
                )}
              </ul>
            </div>
          )}
          <p className="rs-note rs-sec">안전점수에는 가로등·보안등도 반영돼요. 경로 화면 지도에는 안심벨·지구대만 보여요.</p>
          <div className="rs-sec">
            <h3>
              구간 구성<small>{ROUTE_NAME[sameRoute ? 'safe' : selected]} {formatDistance(route.distanceM)}</small>
            </h3>
            <LevelTable route={route} />
          </div>
        </>
      )}

      <button type="button" className="rs-start" onClick={onStart}>
        안내 시작
      </button>
    </section>
  )
}
