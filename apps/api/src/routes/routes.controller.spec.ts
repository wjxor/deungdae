import type { Request } from 'express';
import { RoutesController } from './routes.controller.js';
import type { RoutesService } from './routes.service.js';

const BODY = {
  origin: { lat: 36.3323, lng: 127.4346 },
  destination: { lat: 36.3371, lng: 127.4451 },
  mode: 'night',
};

describe('RoutesController', () => {
  it('소켓이 이미 떨어진 요청도 500 없이 요청자 없이 넘긴다', async () => {
    const search = vi.fn(() => Promise.resolve({}));
    const controller = new RoutesController({
      search,
    } as unknown as RoutesService);
    const req = { headers: {}, socket: null } as unknown as Request;
    await controller.search(BODY, req);
    expect(search).toHaveBeenCalledWith(expect.anything(), null);
  });
});
