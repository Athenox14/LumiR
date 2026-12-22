import { requireAdmin } from '../../utils/currentUser'
import { installRelease, resolveReleaseForInstall } from '../../utils/updateInstaller'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const body = await readBody(event)
  const requestedVersion = body?.version as string | undefined

  try {
    const release = await resolveReleaseForInstall(requestedVersion)
    await installRelease(release.downloadUrl, release.version)

    return { success: true, message: 'Update applied, restarting...' }
  } catch (err) {
    throw createError({
      statusCode: 500,
      statusMessage: `Update failed: ${(err as Error).message}`,
    })
  }
})
