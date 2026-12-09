import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RouteSearchResponse } from '../../../../shared/types.js';
import { requesterIp } from '../common/requester-ip.js';
import { parseRouteSearchRequest } from './route-search.request.js';
import { RoutesService } from './routes.service.js';

@Controller('routes')
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  /**
   * POST /api/routes/search (API.md 3장). 새로 만드는 것이 없어 201이 아니라 200.
   * 요청자 IP는 카카오 도보 호출 하루 한도를 세는 데만 쓰고 저장하지 않는다.
   * 연결이 이미 끊긴 요청은 `socket`이 null일 수 있어 그때는 소켓 주소 없이 정리한다
   */
  @Post('search')
  @HttpCode(HttpStatus.OK)
  search(
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<RouteSearchResponse> {
    return this.routes.search(
      parseRouteSearchRequest(body),
      requesterIp(
        req.headers['x-forwarded-for'],
        (req.socket as Request['socket'] | null)?.remoteAddress,
      ),
    );
  }
}
