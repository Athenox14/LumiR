import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import { requireUser } from './currentUser'

// Un Chromecast ou une Apple TV lit l'adresse lui-même, sans le cookie de session : elle porte
// donc une signature, limitée à un média et dans le temps. Clé en mémoire : un redémarrage
// l'invalide, sans effet sur le navigateur, qui envoie son cookie.
const key = randomBytes(32)
const TTL_MS = 12 * 60 * 60 * 1000

const sign = (mediaId: string, expires: string) =>
  createHmac('sha256', key).update(`${mediaId}:${expires}`).digest('base64url')

export function signedStreamQuery(mediaId: string): string {
  const expires = String(Date.now() + TTL_MS)
  return `?st=${expires}.${sign(mediaId, expires)}`
}

function signatureOf(event: H3Event): string | null {
  const token = getQuery(event).st
  if (typeof token !== 'string') return null
  const [expires = '', signature = ''] = token.split('.')
  if (!(Number(expires) > Date.now())) return null
  const expected = Buffer.from(sign(getRouterParam(event, 'id') ?? '', expires))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected) ? token : null
}

/** Lecture d'un média : adresse signée ou session. */
export async function requireStreamAccess(event: H3Event): Promise<void> {
  if (!signatureOf(event)) await requireUser(event)
}

/** Reporte la signature sur les adresses relatives d'une playlist, qui sinon la perdraient. */
export function signPlaylist(event: H3Event, playlist: string): string {
  const token = signatureOf(event)
  return token ? playlist.replace(/^[^#\s].*$/gm, `$&?st=${token}`) : playlist
}
