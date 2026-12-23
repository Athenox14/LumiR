import { db } from '../../../db'
import { media } from '../../../db/schema'
import { eq } from 'drizzle-orm'
import { promises as fs } from 'fs'
import { MediaEngine } from '../../../utils/mediaEngine'
import { parseVariant } from '../../../utils/streamVariant'
import { requireUser } from '../../../utils/currentUser'

/**
 * Preheat a specific position in the timeline.
 * Called on timeline hover so that when the user seeks, the segment is ready.
 *
 * POST /api/stream/:id/preheat-seek
 * Body: { position: number (seconds), force?: boolean, variant?: string }
 */
export default defineEventHandler(async (event) => {
  await requireUser(event)

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Media ID is required' })
  }

  const body = await readBody<{ position?: number, force?: boolean, variant?: string }>(event)
  const position = body?.position
  const force = body?.force === true

  if (typeof position !== 'number' || position < 0) {
    throw createError({ statusCode: 400, message: 'Valid position (seconds) is required' })
  }

  const variant = parseVariant(body?.variant)
  if (!variant) {
    throw createError({ statusCode: 400, message: 'Invalid stream variant' })
  }

  const [mediaItem] = await db
    .select()
    .from(media)
    .where(eq(media.id, id))
    .limit(1)

  if (!mediaItem) {
    throw createError({ statusCode: 404, message: 'Media not found' })
  }

  try {
    await fs.access(mediaItem.filePath)
  } catch {
    throw createError({ statusCode: 404, message: 'Media file not found' })
  }

  try {
    const knownDuration = mediaItem.runtime ? mediaItem.runtime * 60 : undefined
    await MediaEngine.preheatSeek(mediaItem.filePath, id, position, knownDuration, force, variant)
    return { preheated: true, position }
  } catch (err: any) {
    console.error(`[MediaEngine] Preheat seek failed for ${id}:`, err.message)
    return { preheated: false }
  }
})
