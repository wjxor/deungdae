import { requesterIp } from './requester-ip.js';

describe('requesterIp', () => {
  it('x-forwarded-for의 첫 값을 쓴다 (Vercel이 덮어쓴 값)', () => {
    expect(requesterIp('203.0.113.7, 10.0.0.1', '10.0.0.9')).toBe(
      '203.0.113.7',
    );
    expect(requesterIp(['198.51.100.2'], undefined)).toBe('198.51.100.2');
  });

  it('헤더가 없거나 IP가 아니면 소켓 주소를 쓰고, IPv4-mapped IPv6는 IPv4로', () => {
    expect(requesterIp(undefined, '::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(requesterIp('garbage', '192.0.2.1')).toBe('192.0.2.1');
  });

  it('16진 표기 IPv4-mapped IPv6도 IPv4로', () => {
    expect(requesterIp('::ffff:c000:201', undefined)).toBe('192.0.2.1');
    expect(requesterIp('0:0:0:0:0:FFFF:C000:0201', undefined)).toBe(
      '192.0.2.1',
    );
  });

  it('IPv6는 앞 64비트로 묶는다 — 같은 /64면 같은 요청자', () => {
    expect(requesterIp('2001:db8:abcd:12:1:2:3:4', undefined)).toBe(
      '2001:db8:abcd:12::/64',
    );
    expect(requesterIp('2001:0DB8:abcd:0012:ffff::1', undefined)).toBe(
      '2001:db8:abcd:12::/64',
    );
    expect(requesterIp('2001:db8::1', undefined)).toBe('2001:db8:0:0::/64');
    expect(requesterIp('fe80::1%eth0', undefined)).toBe('fe80:0:0:0::/64');
  });

  it('둘 다 없으면 null', () => {
    expect(requesterIp(undefined, undefined)).toBeNull();
  });
});
