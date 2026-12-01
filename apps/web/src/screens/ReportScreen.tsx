import { useState } from 'react'
import type { LatLng, ReportType } from '../../../../shared/types'
import KakaoMap from '../components/KakaoMap'
import type { useDaylightMode } from '../hooks/useDaylightMode'
import type { useGeolocation } from '../hooks/useGeolocation'
import { createReport } from '../lib/api'
import { ApiRequestError } from '../lib/apiError'
import { DAEJEON_CENTER, isInDaejeonRect } from '../lib/geo'
import { NO_FACILITIES } from '../lib/facilityIcon'

type Props = {
  token: string
  geo: ReturnType<typeof useGeolocation>
  daylight: ReturnType<typeof useDaylightMode>
  onBack: () => void
  // 로그인이 만료됐거나 탈퇴한 회원의 토큰(401)이면 부른다. 화면은 로그아웃시키고 다시 로그인하라고 안내한다 (즐겨찾기와 같게)
  onExpired: () => void
}

// 우범지역은 기준이 애매하고 범죄다발구역 데이터도 없어 뺐다 (2026-11-23 상협·승민)
const TYPES: { value: ReportType; label: string }[] = [
  { value: 'dark', label: '조명 부족' },
  { value: 'no_cctv', label: 'CCTV 없음' },
  { value: 'others', label: '기타' },
]

const DESCRIPTION_MAX = 200

// S4 위험 제보 (FR-009). 회원만 보내고 사진은 받지 않는다 (API.md 6장, 2026-11-23 PR #93). 점수 반영은 서버가 한다 (FR-010)
export default function ReportScreen({ token, geo, daylight, onBack, onExpired }: Props) {
  const myLocation = geo.state.status === 'ready' ? geo.state.location : null
  // 지도를 눌러 고른 곳. 없으면 현재 위치를 쓴다
  const [picked, setPicked] = useState<LatLng | null>(null)
  const [heldCenter, setHeldCenter] = useState<LatLng | null>(null)
  const [type, setType] = useState<ReportType | null>(null)
  const [description, setDescription] = useState('')
  const [outside, setOutside] = useState(false)
  // 전송 중에는 [제보하기]를 막아 같은 제보가 두 번 가지 않게 한다 (승민 PR #95 댓글)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  const location = picked ?? myLocation
  const center = heldCenter ?? location ?? DAEJEON_CENTER
  const canSubmit = location !== null && type !== null && isInDaejeonRect(location) && !sending

  // 누른 자리로 지도가 옮겨 가지 않게 처음 누를 때의 중심을 붙잡아 둔다 (S1·S2와 같다)
  const pickOnMap = (point: LatLng, mapCenter: LatLng) => {
    if (!isInDaejeonRect(point)) {
      setOutside(true)
      return
    }
    setOutside(false)
    setResult(null)
    setHeldCenter((held) => held ?? mapCenter)
    setPicked(point)
  }

  const submit = () => {
    if (!location || !type || sending) return
    setSending(true)
    setResult(null)
    createReport(token, { location, type, description: description.trim() || null }).then(
      () => {
        setSending(false)
        // 같은 내용이 또 가지 않게 입력을 비운다. 위치는 그대로 둬 같은 곳에 다른 유형을 이어 올릴 수 있다
        setType(null)
        setDescription('')
        setResult({ ok: true, message: '제보를 저장했어요. 알려 줘서 고마워요.' })
      },
      (e: unknown) => {
        setSending(false)
        if (e instanceof ApiRequestError && e.code === 'UNAUTHORIZED') {
          onExpired()
          return
        }
        setResult({ ok: false, message: e instanceof ApiRequestError ? e.message : '제보를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' })
      },
    )
  }

  const useCurrent = () => {
    setPicked(null)
    setHeldCenter(null)
    setOutside(false)
  }

  const notice = outside
    ? '대전 안에서만 위치를 고를 수 있어요.'
    : location && !isInDaejeonRect(location)
      ? '대전 안에서만 제보할 수 있어요. 지도를 눌러 대전 안을 골라 주세요.' // 현재 위치가 대전 밖이면 [제보하기]가 꺼지는 이유
      : location
        ? null
        : geo.state.status === 'loading'
          ? null
          : '현재 위치를 가져오지 못했어요. 지도를 눌러 위치를 골라 주세요.'

  return (
    <main className="map-home report-screen" data-mode={daylight.mode}>
      <div className="map-area">
        <KakaoMap center={center} myLocation={myLocation} pin={location} facilityVisible={NO_FACILITIES} onMapClick={pickOnMap} />

        <header className="top">
          <div className="route-head">
            <button type="button" className="back" aria-label="뒤로" onClick={onBack}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
            <strong className="report-title">위험 제보</strong>
          </div>
          {!outside && (
            <p className="map-pick-hint">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z" />
              </svg>
              {picked ? '고른 위치예요. 다시 누르면 옮겨요' : '지도를 눌러 위험한 곳을 골라 주세요'}
            </p>
          )}
          {notice && (
            <p className="notice" role="status">
              {notice}
              {!outside && geo.state.status === 'unavailable' && (
                <button type="button" onClick={geo.retry}>
                  다시 시도
                </button>
              )}
            </p>
          )}
        </header>
      </div>

      <section className="sheet" aria-label="제보 입력">
        {picked && myLocation && (
          <button type="button" className="text-btn" onClick={useCurrent}>
            현재 위치로 하기
          </button>
        )}
        <div className="report-types" role="radiogroup" aria-label="제보 유형">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={type === t.value}
              onClick={() => {
                setType(t.value)
                setResult(null)
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <textarea
          className="report-desc"
          rows={2}
          maxLength={DESCRIPTION_MAX}
          placeholder="어떤 점이 위험한지 적어 주세요 (선택)"
          aria-label="제보 설명"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {result && (
          <p className="notice" role="status">
            {result.message}
          </p>
        )}
        <div className="acts">
          <button type="button" className="route" disabled={!canSubmit} onClick={submit}>
            {sending ? '보내는 중…' : '제보하기'}
          </button>
        </div>
      </section>
    </main>
  )
}
