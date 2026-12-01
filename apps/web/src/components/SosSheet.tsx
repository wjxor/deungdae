import { useEffect, useState } from 'react'
import type { LatLng } from '../../../../shared/types'
import { useSheet } from '../hooks/useSheet'
import { formatPhone, loadGuardian, normalizePhone, saveGuardian } from '../lib/guardian'

type Props = {
  myLocation: LatLng | null // 앱을 켤 때 잡아 둔 위치. 시트를 열면 새로 잡아 보고, 못 잡으면 이 값을 쓴다
  live?: boolean // true면 myLocation이 지금 계속 받고 있는 위치(이동 중 화면)라서 새로 잡지 않고 그대로 쓴다
  onClose: () => void
}

// 카카오맵 링크. 문자 받는 사람이 누르면 그 자리가 지도에 뜬다 (앱이 없으면 웹 지도)
function mapLink({ lat, lng }: LatLng) {
  return `https://map.kakao.com/link/map/${encodeURIComponent('등대 SOS')},${lat},${lng}`
}

// 문자 앱이 보호자 번호(없으면 받는 사람 비움)와 본문이 채워진 채로 열린다. `sms:번호?&body=`는 아이폰·안드로이드 둘 다 번호와 본문을 읽는 형식이다. 번호는 normalizePhone을 거쳐 숫자와 `+`뿐이라 인코딩하지 않는다
function smsHref(location: LatLng, phone: string | null) {
  return `sms:${phone ?? ''}?&body=${encodeURIComponent(`[등대] 위험해서 도움이 필요해요. 지금 제 위치예요: ${mapLink(location)}`)}`
}

// S1 SOS 시트 (FR-014). 서버 없이 전화 앱과 문자 앱을 여는 것까지만 한다 — 통화와 문자는 사용자가 직접 누른다.
// 누르자마자 걸리지 않게 시트를 한 번 거친다. 보호자 번호는 한 명만, 이 폰에만 저장한다 (lib/guardian.ts)
export default function SosSheet({ myLocation, live = false, onClose }: Props) {
  const { ref, dismiss } = useSheet(onClose)
  const [fresh, setFresh] = useState<LatLng | null>(null)
  const [guardian, setGuardian] = useState(loadGuardian)
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [unsaved, setUnsaved] = useState(false) // 저장소를 못 써서 이번에만 쓰는 번호
  const [tried, setTried] = useState(live || !('geolocation' in navigator)) // 새 위치 요청이 끝났는지(성공·실패 모두)
  const location = fresh ?? myLocation

  const saveInput = () => {
    const phone = normalizePhone(input)
    if (!phone) {
      setInvalid(true)
      return
    }
    setUnsaved(!saveGuardian(phone))
    setGuardian(phone)
    setEditing(false)
    setInvalid(false)
  }

  const removeGuardian = () => {
    saveGuardian(null)
    setGuardian(null)
    setUnsaved(false)
  }

  const showForm = editing || !guardian

  useEffect(() => {
    if (live || !('geolocation' in navigator)) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFresh({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setTried(true)
      },
      () => setTried(true), // 실패해도 앞서 잡아 둔 위치로 보낸다
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 10000 },
    )
  }, [live])

  return (
    <div className="myinfo-backdrop" onClick={() => dismiss()}>
      <section ref={ref} tabIndex={-1} className="myinfo sos-sheet" role="dialog" aria-modal="true" aria-label="SOS" onClick={(e) => e.stopPropagation()}>
        <h2>도움이 필요하세요?</h2>
        <p>전화 앱과 문자 앱이 열려요. 통화와 문자는 직접 눌러야 걸리고 보내져요.</p>
        <div className="sos-acts">
          <a className="sos-call" href="tel:112">
            112에 전화
          </a>
          {location ? (
            <a className="sos-share" href={smsHref(location, guardian)}>
              보호자에게 위치 보내기
            </a>
          ) : (
            <span className="sos-share" aria-disabled="true">
              보호자에게 위치 보내기
            </span>
          )}
        </div>
        {/* 문자 버튼은 막지 않는다. 오래된 위치라도 보내는 게 나을 때가 있어서 안내만 한다 */}
        {!tried && <p className="sos-note">지금 위치를 잡는 중이에요. 잡히면 그 위치로 보내요.</p>}
        {tried && !live && !fresh && location && <p className="sos-note">지금 위치를 못 잡아서 앱을 켤 때 잡아 둔 위치로 보내요. 그 뒤에 움직였다면 다른 곳일 수 있어요.</p>}
        {tried && !location && <p className="sos-note">현재 위치를 아직 못 잡았어요. 위치 권한을 켜면 문자로 보낼 수 있어요.</p>}
        <div className="sos-guardian">
          {showForm ? (
            <>
              <label htmlFor="sos-phone">보호자 번호 (선택)</label>
              <div className="sos-phone-row">
                <input
                  id="sos-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="010-0000-0000"
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value)
                    setInvalid(false)
                  }}
                />
                <button type="button" onClick={saveInput} disabled={!input.trim()}>
                  저장
                </button>
              </div>
              {invalid ? (
                <p className="sos-note" role="status">
                  전화번호를 확인해 주세요. 예: 010-1234-5678
                </p>
              ) : (
                <p className="sos-note">이 폰에만 저장하고 서버로 보내지 않아요. 저장하면 문자 앱에 받는 사람이 채워져요.</p>
              )}
              {guardian && (
                <button type="button" className="text-btn" onClick={() => setEditing(false)}>
                  취소
                </button>
              )}
            </>
          ) : (
            <>
              <span className="sos-guardian-label">받는 사람</span>
              <strong>{formatPhone(guardian)}</strong>
              <span className="sos-guardian-acts">
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    setInput(guardian)
                    setEditing(true)
                  }}
                >
                  바꾸기
                </button>
                <button type="button" className="text-btn" onClick={removeGuardian}>
                  지우기
                </button>
              </span>
              {unsaved && <p className="sos-note">이 브라우저는 저장을 못 해서 이번에만 써요.</p>}
            </>
          )}
        </div>
        <button type="button" className="myinfo-delete" onClick={() => dismiss()}>
          닫기
        </button>
      </section>
    </div>
  )
}
