import { db } from '../../../db'
import { media } from '../../../db/schema'
import { eq } from 'drizzle-orm'
import { promises as fs } from 'fs'
import { MediaEngine } from '../../../utils/mediaEngine'
import { parseVariant } from '../../../utils/streamVariant'
import { requireStreamAccess, signPlaylist } from '../../../utils/streamAccess'

export default defineEventHandler(async (event) => {
  await requireStreamAccess(event)

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Media ID is required' })
  }

  const variant = parseVariant(getQuery(event).variant)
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
    const session = await MediaEngine.createSession(mediaItem.filePath, id, mediaItem.runtime ? mediaItem.runtime * 60 : undefined, variant)
    const playlist = session.masterPlaylist()

    setHeader(event, 'Content-Type', 'application/vnd.apple.mpegurl')
    setHeader(event, 'Cache-Control', 'no-cache')

    return send(event, signPlaylist(event, playlist), 'application/vnd.apple.mpegurl')
  } catch (err: any) {
    console.error(`[MediaEngine] Master playlist failed for ${id}:`, err.message)
    throw createError({
      statusCode: 500,
      message: 'Failed to generate master playlist. FFmpeg may not be installed.',
    })
  }
})
