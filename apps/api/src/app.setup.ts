import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { allowedOrigins } from './common/cors.js';

/** 실행(main.ts)과 e2e 테스트가 같은 설정을 쓰도록 앱 공통 설정을 한곳에 모은다 */
export function configureApp(app: INestApplication): void {
  // 모든 경로는 /api 아래 (API.md Base URL)
  app.setGlobalPrefix('api');
  const config = app.get(ConfigService);
  app.enableCors({ origin: allowedOrigins(config.get<string>('CORS_ORIGINS')) });
}
