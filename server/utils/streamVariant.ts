/**
 * Version d'un film à lire : piste audio et sous-titre incrusté, par index ffprobe.
 * La clé (`original`, `a2`, `s3`, `a2-s3`) est dans le chemin des playlists et des segments :
 * deux versions ont ainsi deux adresses, donc deux entrées de cache et deux sessions ffmpeg.
 */
export type StreamVariant = { audio?: number, subtitle?: number }

export const DEFAULT_VARIANT = 'original'

export function parseVariant(key: unknown): StreamVariant | null {
  if (key === undefined || key === DEFAULT_VARIANT) return {}
  if (typeof key !== 'string') return null
  const m = key.match(/^(?=[as])(?:a(\d{1,3}))?(?:(?:^|-)s(\d{1,3}))?$/)
  if (!m) return null
  return {
    ...(m[1] !== undefined && { audio: Number(m[1]) }),
    ...(m[2] !== undefined && { subtitle: Number(m[2]) }),
  }
}

export function variantKey(v: StreamVariant): string {
  return [
    v.audio !== undefined && `a${v.audio}`,
    v.subtitle !== undefined && `s${v.subtitle}`,
  ].filter(Boolean).join('-') || DEFAULT_VARIANT
}
