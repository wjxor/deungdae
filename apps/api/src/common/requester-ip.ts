import { isIP } from 'node:net';

/**
 * 요청자 IP를 하루 도보 호출 한도(`WalkCallLimitService`)를 세는 단위로 정리한다.
 *
 * - `x-forwarded-for`의 첫 값을 먼저 쓴다. Vercel은 이 헤더를 실제 클라이언트 IP로 덮어써서
 *   클라이언트가 값을 지어 보내도 바뀌지 않는다. 헤더가 없거나 IP가 아니면 소켓 주소를 쓴다 (로컬 서버)
 * - IPv4-mapped IPv6(`::ffff:a.b.c.d`, 16진 표기 `::ffff:c000:201`도)는 IPv4로 돌린다
 * - IPv6는 앞 64비트(`2001:db8:abcd:12::/64`)로 묶는다. 통신사·가정 회선은 보통 /64 하나를 통째로 주고
 *   기기는 그 안에서 주소를 바꿔 가며 쓰므로, 주소 하나씩 세면 한 사람이 한도를 여러 번 받는다
 *
 * @returns 정리한 요청자 문자열. 둘 다 없거나 IP가 아니면 null (한도를 세지 않는다)
 */
export function requesterIp(
  forwardedFor: string | string[] | undefined,
  remoteAddress: string | undefined,
): string | null {
  const header = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  const first = header?.split(',')[0];
  return normalize(first) ?? normalize(remoteAddress);
}

/** IP 하나를 정리한다. IP가 아니면 null */
function normalize(raw: string | undefined): string | null {
  // 링크 로컬 주소의 존 id(`%eth0`)는 요청자 구분과 상관없어 뗀다
  const ip = raw?.trim().split('%')[0].toLowerCase();
  if (!ip) return null;
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return null;
  const groups = expandIpv6(ip);
  const mapped = mappedIpv4(groups);
  if (mapped) return mapped;
  const prefix = groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16));
  return `${prefix.join(':')}::/64`;
}

/** IPv4-mapped(`::ffff:0:0/96`)면 그 IPv4 주소. 점 표기와 16진 표기 둘 다 받는다. 아니면 null */
function mappedIpv4(groups: string[]): string | null {
  const zeros = groups.slice(0, 5).every((group) => parseInt(group, 16) === 0);
  if (!zeros || parseInt(groups[5], 16) !== 0xffff) return null;
  const rest = groups.slice(6);
  if (rest.length === 1 && isIP(rest[0]) === 4) return rest[0];
  if (rest.length !== 2) return null;
  const [hi, lo] = rest.map((group) => parseInt(group, 16));
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
}

/** IPv6를 16비트 칸 8개로 펼친다. 끝에 붙은 IPv4 표기(`::1.2.3.4`)는 두 칸으로 센다 */
function expandIpv6(ip: string): string[] {
  const [head, tail] = ip.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const width = (groups: string[]): number =>
    groups.reduce((sum, group) => sum + (group.includes('.') ? 2 : 1), 0);
  const fill =
    tail === undefined ? 0 : 8 - width(headGroups) - width(tailGroups);
  return [...headGroups, ...Array<string>(fill).fill('0'), ...tailGroups];
}
