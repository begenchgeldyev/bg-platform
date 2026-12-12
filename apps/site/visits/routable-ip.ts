import { isIP } from 'node:net';

const SPECIAL_IPV4_NETWORKS = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const;

function ipv4Number(ip: string): number {
  return ip.split('.').reduce((value, octet) => value * 256 + Number(octet), 0);
}

const specialIpv4Prefixes = SPECIAL_IPV4_NETWORKS.map(([network, length]) => {
  const shift = 32 - length;
  return { prefix: ipv4Number(network) >>> shift, shift };
});

function routableIpv4(ip: string): string | null {
  const value = ipv4Number(ip);
  return specialIpv4Prefixes.some(({ prefix, shift }) => value >>> shift === prefix) ? null : ip;
}

function routableIpv6(ip: string): string | null {
  if (!/^[23][0-9a-f]{3}:/.test(ip)) return null;
  const [first, second] = ip.split(':', 2);
  const subnet = Number.parseInt(second || '0', 16);
  if (first === '2001' && (subnet < 0x200 || subnet === 0xdb8)) return null;
  if (first === '2002' || first === '3ffe' || (first === '3fff' && subnet < 0x1000)) return null;
  if (ip.startsWith('2620:4f:8000:')) return null;
  return ip;
}

export function normalizeIp(ip: string): string | null {
  if (ip.length > 45 || ip.includes('%')) return null;
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return null;

  const address = URL.parse(`http://[${ip}]/`);
  if (address === null) return null;
  const canonical = address.hostname.slice(1, -1);
  if (!canonical.startsWith('::ffff:')) return canonical;

  const octets = canonical
    .slice('::ffff:'.length)
    .split(':')
    .flatMap((hextet) => {
      const value = Number.parseInt(hextet, 16);
      return [value >>> 8, value & 255];
    });
  return octets.join('.');
}

export function normalizeRoutableIp(ip: string): string | null {
  const canonical = normalizeIp(ip);
  if (canonical === null) return null;
  return canonical.includes(':') ? routableIpv6(canonical) : routableIpv4(canonical);
}
