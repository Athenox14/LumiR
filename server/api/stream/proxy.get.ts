import { text as readText } from 'node:stream/consumers'
import { getCurrentUser } from '../../utils/currentUser'
import { safeGet } from '../../utils/safeRequest'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])
const ALLOWED_HEADER_NAMES = new Set([
  'accept',
  'accept-language',
  'origin',
  'referer',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'user-agent',
])

export default defineEventHandler(async (event) => {
  if (!await getCurrentUser(event)) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const query = getQuery(event)
  const rawUrl = query.url as string
  const headersParam = query.headers as string

  if (!rawUrl) {
    throw createError({ statusCode: 400, message: 'URL parameter is required' })
  }

  const targetUrl = parseAndValidateTargetUrl(rawUrl)

  const customHeaders = parseCustomHeaders(headersParam)

  try {
    const fetchHeaders = buildFetchHeaders(customHeaders, getHeader(event, 'range'))

    const response = await safeGet(targetUrl, fetchHeaders)
    // Le lecteur a fermé la page : inutile de continuer à télécharger.
    event.node.res.once('close', () => response.destroy())
    const status = response.statusCode ?? 502

    // Contenu d'un tiers servi depuis notre origine : jamais interprété comme une page.
    setHeader(event, 'Content-Security-Policy', "sandbox; default-src 'none'")
    setHeader(event, 'X-Content-Type-Options', 'nosniff')

    if (status < 200 || status > 299) {
      const errorBody = await readText(response).catch(() => '')
      console.error(`[Proxy] Upstream error: ${status} ${response.statusMessage} | Host: ${targetUrl.host} | Body: ${errorBody.substring(0, 160)}`)
      throw createError({
        statusCode: status,
        message: `Upstream error: ${response.statusMessage}`,
      })
    }

    const contentType = response.headers['content-type'] || 'application/octet-stream'

    if (contentType.toLowerCase().includes('text/html') && !targetUrl.pathname.endsWith('.m3u8') && !targetUrl.pathname.match(/\.srt$/i)) {
      const body = await readText(response)
      const isCloudflare = body.includes('challenge-platform') || body.includes('Just a moment') || body.includes('cf-browser-verification')
      console.error(`[Proxy] Upstream returned HTML instead of media | Host: ${targetUrl.host} | Cloudflare: ${isCloudflare}`)
      throw createError({
        statusCode: 502,
        message: isCloudflare ? 'Blocked by Cloudflare protection' : 'Upstream returned HTML instead of media',
      })
    }

    if (targetUrl.pathname.match(/\.srt$/i)) {
      const text = await readText(response)
      const vtt = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      setHeader(event, 'Content-Type', 'text/vtt')
      setHeader(event, 'Access-Control-Allow-Origin', '*')
      return vtt
    }

    if (targetUrl.pathname.endsWith('.m3u8') || contentType.includes('mpegurl') || contentType.includes('x-mpegURL')) {
      const text = await readText(response)
      const rewritten = rewriteM3u8(text, targetUrl.toString(), headersParam || '')

      setHeader(event, 'Content-Type', 'application/vnd.apple.mpegurl')
      setHeader(event, 'Access-Control-Allow-Origin', '*')
      return rewritten
    }

    setHeader(event, 'Content-Type', contentType)
    if (response.headers['content-length']) {
      setHeader(event, 'Content-Length', Number(response.headers['content-length']))
    }
    setHeader(event, 'Access-Control-Allow-Origin', '*')

    if (response.headers['content-range']) {
      setHeader(event, 'Content-Range', response.headers['content-range'])
    }
    setHeader(event, 'Accept-Ranges', response.headers['accept-ranges'] || 'bytes')

    if (status === 206) {
      setResponseStatus(event, 206, 'Partial Content')
    }

    return sendStream(event, response)
  } catch (error: any) {
    if (error.statusCode) throw createError({ statusCode: error.statusCode, message: error.message })
    console.error('[Proxy] Error:', error.message)
    throw createError({
      statusCode: 502,
      message: `Proxy error: ${error.message}`,
    })
  }
})

function parseAndValidateTargetUrl(rawUrl: string): URL {
  let targetUrl: URL
  try {
    targetUrl = new URL(rawUrl)
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid target URL' })
  }

  if (!ALLOWED_PROTOCOLS.has(targetUrl.protocol)) {
    throw createError({ statusCode: 400, message: 'Unsupported target protocol' })
  }

  if (!targetUrl.hostname) {
    throw createError({ statusCode: 400, message: 'Invalid target host' })
  }

  return targetUrl
}

function parseCustomHeaders(headersParam?: string): Record<string, string> {
  if (!headersParam) return {}

  let parsed: unknown
  try {
    parsed = JSON.parse(headersParam)
  } catch {
    try {
      parsed = JSON.parse(decodeURIComponent(headersParam))
    } catch {
      return {}
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

  const sanitized: Record<string, string> = {}
  for (const [rawKey, rawValue] of Object.entries(parsed)) {
    if (typeof rawValue !== 'string') continue
    const key = rawKey.toLowerCase()
    if (!ALLOWED_HEADER_NAMES.has(key)) continue
    sanitized[normalizeHeaderName(key)] = rawValue.slice(0, 1000)
  }

  return sanitized
}

function normalizeHeaderName(key: string): string {
  if (key === 'user-agent') return 'User-Agent'
  if (key === 'accept') return 'Accept'
  if (key === 'accept-language') return 'Accept-Language'
  if (key === 'origin') return 'Origin'
  if (key === 'referer') return 'Referer'
  if (key === 'sec-fetch-dest') return 'Sec-Fetch-Dest'
  if (key === 'sec-fetch-mode') return 'Sec-Fetch-Mode'
  if (key === 'sec-fetch-site') return 'Sec-Fetch-Site'
  return key
}

function buildFetchHeaders(customHeaders: Record<string, string>, rangeHeader?: string): Record<string, string> {
  const fetchHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'cross-site',
    ...customHeaders,
  }

  if ((customHeaders.Referer || customHeaders.referer) && !customHeaders.Origin) {
    try {
      const refererUrl = new URL(customHeaders.Referer || customHeaders.referer!)
      fetchHeaders.Origin = refererUrl.origin
    } catch {}
  }

  if (rangeHeader) {
    fetchHeaders.Range = rangeHeader
  }

  return fetchHeaders
}

function rewriteM3u8(content: string, manifestUrl: string, headersParam: string): string {
  const baseUrl = manifestUrl.substring(0, manifestUrl.lastIndexOf('/') + 1)

  const lines = content.split('\n')
  const rewritten = lines.map(line => {
    const trimmed = line.trim()

    if (!trimmed || trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        return trimmed.replace(/URI="([^"]+)"/g, (_match, uri) => {
          const absoluteUri = resolveUrl(uri, baseUrl)
          return `URI="${buildProxyUrl(absoluteUri, headersParam)}"`
        })
      }
      return line
    }

    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return buildProxyUrl(trimmed, headersParam)
    }

    const absoluteUrl = resolveUrl(trimmed, baseUrl)
    return buildProxyUrl(absoluteUrl, headersParam)
  })

  return rewritten.join('\n')
}

function resolveUrl(path: string, baseUrl: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path
  }
  if (path.startsWith('/')) {
    const urlObj = new URL(baseUrl)
    return `${urlObj.origin}${path}`
  }
  return baseUrl + path
}

function buildProxyUrl(targetUrl: string, headersParam: string): string {
  let proxyUrl = `/api/stream/proxy?url=${encodeURIComponent(targetUrl)}`
  if (headersParam) {
    proxyUrl += `&headers=${encodeURIComponent(headersParam)}`
  }
  return proxyUrl
}
