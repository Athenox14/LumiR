import dns from 'node:dns'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

const MAX_REDIRECTS = 5

/** Plages qui ne désignent jamais un hôte public. */
const internal = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) internal.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 9], ['ff00::', 8],
] as const) internal.addSubnet(net, prefix, 'ipv6')

/** Adresse IPv4 portée par une adresse IPv6 traduite (::ffff:0:0/96) ou NAT64 (64:ff9b::/96). */
function embeddedIPv4(address: string): string | null {
  // L'URL normalise l'écriture : zéros compressés, fin toujours en hexadécimal.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const tail = /^(?:::ffff:|64:ff9b::)([0-9a-f:]*)$/.exec(canonical)?.[1]
  if (tail === undefined) return null
  const groups = tail.split(':').map(g => parseInt(g || '0', 16))
  const [high, low] = groups.length === 1 ? [0, groups[0]!] : [groups[0]!, groups[1]!]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

export function isInternalAddress(rawAddress: string): boolean {
  const address = rawAddress.split('%')[0]!
  const family = isIP(address)
  if (family === 4) return internal.check(address, 'ipv4')
  if (family !== 6) return true
  const ipv4 = embeddedIPv4(address)
  return ipv4 ? internal.check(ipv4, 'ipv4') : internal.check(address, 'ipv6')
}

export class ForbiddenTargetError extends Error {
  statusCode = 403
  constructor() {
    super('Private network targets are forbidden')
  }
}

/** Résolution qui refuse une adresse interne : c'est l'adresse vérifiée qui sert à la connexion. */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, options, (error, address, family) => {
    if (error) return callback(error, address, family)
    const found = Array.isArray(address) ? address.map(a => a.address) : [address as unknown as string]
    if (!found.length || found.some(isInternalAddress)) return callback(new ForbiddenTargetError(), '', 0)
    callback(null, address, family)
  })
}

function assertPublicTarget(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ForbiddenTargetError()
  const host = url.hostname.toLowerCase().replace(/^\[|\]$|\.$/g, '')
  if (/(^|\.)(localhost|local|internal)$/.test(host)) throw new ForbiddenTargetError()
  // Une adresse écrite en clair ne passe pas par la résolution.
  if (isIP(host) && isInternalAddress(host)) throw new ForbiddenTargetError()
}

/** GET vers un hôte public uniquement, redirections comprises. */
export async function safeGet(target: URL, headers: Record<string, string>): Promise<IncomingMessage> {
  let url = target
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertPublicTarget(url)
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http
      client
        .get(url, { headers: { ...headers, 'Accept-Encoding': 'identity' }, lookup: safeLookup }, resolve)
        .on('error', reject)
    })
    const location = response.headers.location
    if (![301, 302, 303, 307, 308].includes(response.statusCode ?? 0) || !location) return response
    response.resume()
    url = new URL(location, url)
  }
  throw new Error('Too many redirects')
}
