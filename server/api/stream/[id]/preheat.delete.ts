import { MediaEngine } from '../../../utils/mediaEngine'
import { requireUser } from '../../../utils/currentUser'

export default defineEventHandler(async (event) => {
  await requireUser(event)

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Media ID is required' })
  }

  // Actually stop the session and kill the ffmpeg process
  await MediaEngine.stopSession(id)
  console.log(`[MediaEngine] Session cancelled for ${id}`)

  return { cancelled: true }
})
