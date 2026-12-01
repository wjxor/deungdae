import { useEffect, useState } from 'react'
import type { LatLng, Place } from '../../../shared/types'
import { useDaylightMode } from './hooks/useDaylightMode'
import { useGeolocation } from './hooks/useGeolocation'
import { useAuth } from './lib/auth'
import type { FavoriteRoute } from './lib/favorites'
import { useFavorites } from './lib/favorites'
import Login from './screens/Login'
import MapHome from './screens/MapHome'
import type { Origin } from './screens/OriginPick'
import OriginPick from './screens/OriginPick'
import ReportScreen from './screens/ReportScreen'
import RouteCompare from './screens/RouteCompare'

type Screen = 'login' | 'home' | 'origin' | 'route' | 'report'

// 화면을 오가도 남겨야 하는 값(낮/밤, 현재 위치, 도착지, 출발지)은 여기서 들고 있고, 화면은 받아서 쓴다
export default function App() {
  const geo = useGeolocation()
  const daylight = useDaylightMode()
  const auth = useAuth()
  const [destination, setDestination] = useState<Place | null>(null)
  const [screen, setScreen] = useState<Screen>('home')

  // 화면 전환을 브라우저 기록에 남겨서 뒤로가기가 앱 밖이 아니라 앞 화면으로 돌아가게 한다.
  // 앱은 S1에서 시작하고, 로그인 화면은 S1의 [로그인]으로 들어간다. 로그인 서비스에서 돌아와 로그인이 실패했을 때만 로그인 화면을 바로 보여 준다
  const go = (next: Screen, how: 'push' | 'replace' = 'push') => {
    if (how === 'push') history.pushState({ screen: next }, '')
    else history.replaceState({ screen: next }, '')
    setScreen(next)
  }
  useEffect(() => {
    history.replaceState({ screen: 'home' }, '')
    const onPop = (e: PopStateEvent) => setScreen((e.state as { screen?: Screen } | null)?.screen ?? 'home')
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  // 네이버·구글 탈퇴 확인에서 돌아온 결과 안내는 지도 홈에 잠깐 보여 주고 지운다
  const { accountNotice, clearAccountNotice } = auth
  useEffect(() => {
    if (!accountNotice) return
    const timer = setTimeout(clearAccountNotice, 6000)
    return () => clearTimeout(timer)
  }, [accountNotice, clearAccountNotice])
  // S2에서 검색하거나 지도를 눌러 고른 출발지. 없으면 현재 위치를 출발지로 쓴다
  const [pickedOrigin, setPickedOrigin] = useState<Place | null>(null)
  const [trip, setTrip] = useState<{ origin: LatLng; originLabel: string; originPlace: Place | null } | null>(null)

  // 로그아웃·탈퇴·로그인 만료 때 그 사람이 고른 도착지·출발지가 다음 사람 화면에 남지 않게 비우고 지도 홈으로
  const resetTrip = () => {
    setDestination(null)
    setPickedOrigin(null)
    setTrip(null)
    go('home', 'replace')
  }
  // 즐겨찾기 요청이 401이면 로그아웃시키고 지도 홈에서 다시 로그인하라고 안내한다 (즐겨찾기 목록은 훅이 비운다)
  const favorites = useFavorites(auth.token, () => {
    auth.expire()
    resetTrip()
  })
  // 로그아웃·탈퇴하면 즐겨찾기도 바로 비운다
  const endSession = () => {
    favorites.clear()
    resetTrip()
  }

  // 도착해서 닫으면 이동이 끝난 것이다. 도착지·출발지를 비우고 지도 홈으로 돌아간다 (기록은 홈 → 출발지 → 경로 두 칸 앞)
  const finishTrip = () => {
    setDestination(null)
    setPickedOrigin(null)
    setTrip(null)
    history.go(-2)
  }

  const myLocation = geo.state.status === 'ready' ? geo.state.location : null
  const origin: Origin | null = pickedOrigin
    ? { location: pickedOrigin.location, label: pickedOrigin.name }
    : myLocation
      ? { location: myLocation, label: '현재 위치' }
      : null

  // [경로 찾기]를 누른 순간의 출발지. 이후 위치가 잡혀도 요청·상단 이름·지도 중심이 같은 값을 쓴다
  const findRoute = () => {
    if (!origin) return
    setTrip({ origin: origin.location, originLabel: origin.label, originPlace: pickedOrigin })
    go('route')
  }

  // 로그인 화면. 카카오·네이버·구글 버튼을 누르면 페이지가 그 서비스로 넘어갔다가 앱 첫 화면으로 돌아온다 (lib/auth.ts).
  // S1의 [로그인]으로 들어왔으면 S1 위에 쌓인 화면이라 뒤로 가고, 서비스에서 돌아와 실패해 열린 것이면 안내만 지우고 S1으로
  if (screen === 'login' || auth.loginError) {
    return (
      <Login
        error={auth.loginError}
        onLogin={(provider) => auth.login(provider)}
        onGuest={() => {
          auth.clearLoginError()
          if (screen === 'login') history.back()
        }}
      />
    )
  }

  // 제보는 회원만. 로그아웃·탈퇴로 회원이 아니게 되면 보여 주지 않고 지도 홈으로 둔다
  if (screen === 'report' && auth.user && auth.token) {
    return (
      <ReportScreen
        token={auth.token}
        geo={geo}
        daylight={daylight}
        onBack={() => history.back()}
        onExpired={() => {
          auth.expire()
          endSession()
        }}
      />
    )
  }

  if (screen === 'route' && destination && trip) {
    return (
      <RouteCompare
        origin={trip.origin}
        originLabel={trip.originLabel}
        myLocation={myLocation}
        destination={destination}
        daylight={daylight}
        favorite={
          auth.user
            ? {
                on: favorites.hasRoute(trip.originPlace, destination),
                onToggle: () => favorites.toggleRoute(trip.originPlace, trip.originLabel, destination),
                error: favorites.error,
              }
            : undefined
        }
        onBack={() => history.back()}
        onArrived={finishTrip}
      />
    )
  }

  if (screen === 'origin' && destination) {
    return (
      <OriginPick
        geo={geo}
        daylight={daylight}
        origin={origin}
        isCurrent={!pickedOrigin}
        destination={destination}
        onPickOrigin={setPickedOrigin}
        onUseCurrent={() => setPickedOrigin(null)}
        onBack={() => history.back()}
        onFindRoute={findRoute}
      />
    )
  }

  return (
    <MapHome
      geo={geo}
      daylight={daylight}
      destination={destination}
      onPickDestination={setDestination}
      onClearDestination={() => setDestination(null)}
      onFindRoute={() => go('origin')}
      onReport={() => go('report')}
      user={auth.user}
      onLogin={() => go('login')}
      favorites={favorites}
      onPickFavoriteRoute={(route: FavoriteRoute) => {
        setDestination(route.destination)
        setPickedOrigin(route.origin) // null이면 현재 위치에서 출발
        go('origin')
      }}
      onLogout={() => {
        auth.logout()
        endSession()
      }}
      onDelete={() => auth.deleteAccount()}
      onDeleted={endSession}
      accountNotice={accountNotice}
      authBusy={auth.busyNotice}
    />
  )
}
