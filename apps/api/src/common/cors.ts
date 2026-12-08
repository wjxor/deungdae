// 프론트 개발 서버(Vite 기본 포트). 배포한 서버에도 열어 두어 로컬 웹에서 배포 서버를 부를 수 있다
const DEV_ORIGIN = 'http://localhost:5173';

/**
 * CORS를 허용할 주소. 개발 서버에 더해 환경변수 CORS_ORIGINS(쉼표로 구분)에 적은 배포 주소를 연다.
 * 브라우저가 보내는 Origin에는 끝 `/`가 없어서, 붙여 적어도 떼고 비교한다.
 * 앱 설정(app.setup.ts)과 로그인 redirectUri 확인(auth.service.ts)이 같이 쓴다
 */
export function allowedOrigins(corsOrigins: string | undefined): string[] {
  const deployed = (corsOrigins ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0);
  return [...new Set([DEV_ORIGIN, ...deployed])];
}
