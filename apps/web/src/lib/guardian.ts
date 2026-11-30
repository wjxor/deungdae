// SOS 보호자 번호 (FR-014). 이 폰(localStorage)에만 두고 서버에는 보내지 않는다 — 비회원도 쓰고, 서버에 보호자 연락처를 저장하지 않는다 (ROADMAP "결정된 것" SOS, PR #102).
// 한 명만 저장한다: 문자 앱에 받는 사람을 여럿 넣는 형식이 아이폰(`,`)과 안드로이드(`;`)에서 달라 어느 한쪽이 깨지고, 급할 때 고르는 단계도 생겨서
const KEY = 'deungdae.guardian'

// 국내 번호(0으로 시작 9~11자리)나 +국가번호 번호만 받는다. 하이픈·공백은 지운다
const DOMESTIC = /^0\d{8,10}$/
const INTERNATIONAL = /^\+\d{9,15}$/

// 입력을 문자 앱에 넘길 수 있는 번호로 바꾼다. 번호가 아니면 null
export function normalizePhone(input: string): string | null {
  const phone = input.replace(/[\s-]/g, '')
  return DOMESTIC.test(phone) || INTERNATIONAL.test(phone) ? phone : null
}

// 화면에 보여 줄 모양. 국내 휴대전화(010-1234-5678)는 하이픈을 넣고, 그 밖은 그대로 둔다
export function formatPhone(phone: string): string {
  const m = /^(01\d)(\d{3,4})(\d{4})$/.exec(phone)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : phone
}

// localStorage를 못 쓰는 브라우저(개인정보 보호 모드 등)에서도 시트가 멈추지 않게 읽기·쓰기를 감싼다. 그때는 저장이 안 될 뿐이다
export function loadGuardian(): string | null {
  try {
    const saved = localStorage.getItem(KEY)
    return saved && normalizePhone(saved) ? saved : null
  } catch {
    return null
  }
}

// 저장에 성공했는지 돌려준다. 못 하면 호출하는 쪽이 이번만 쓰고 저장은 안 된다고 알린다
export function saveGuardian(phone: string | null): boolean {
  try {
    if (phone) localStorage.setItem(KEY, phone)
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}
