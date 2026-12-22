import { z } from 'zod'
import { router, publicProcedure, adminProcedure, protectedProcedure } from '../trpc'
import { db } from '../../db'
import { settings } from '../../db/schema'
import { eq, inArray } from 'drizzle-orm'

const PUBLIC_KEYS = ['appName', 'logoUrl', 'registrationEnabled']

/** Les réglages contiennent des clés d'API : hors administration, seul l'utile à l'interface sort. */
function canRead(role: string, key: string): boolean {
  return role !== 'user' || PUBLIC_KEYS.includes(key) || /^plugin\.[^.]+\.enabled$/.test(key)
}

export const settingsRouter = router({
  // Get a single setting
  get: protectedProcedure
    .input(z.string())
    .query(async ({ input, ctx }) => {
      if (!canRead(ctx.user.role, input)) return null

      const [setting] = await db
        .select()
        .from(settings)
        .where(eq(settings.key, input))
        .limit(1)

      return setting?.value ?? null
    }),

  // Get multiple settings
  getMany: protectedProcedure
    .input(z.array(z.string()))
    .query(async ({ input, ctx }) => {
      const results = await db
        .select()
        .from(settings)

      const filtered = results.filter(s => input.includes(s.key) && canRead(ctx.user.role, s.key))
      const settingsMap: Record<string, unknown> = {}

      filtered.forEach(s => {
        settingsMap[s.key] = s.value
      })

      return settingsMap
    }),

  // Get all settings (admin only)
  getAll: adminProcedure.query(async () => {
    const allSettings = await db.select().from(settings)

    const settingsMap: Record<string, unknown> = {}
    allSettings.forEach(s => {
      settingsMap[s.key] = s.value
    })

    return settingsMap
  }),

  // Set a single setting (admin only)
  set: adminProcedure
    .input(z.object({
      key: z.string(),
      value: z.unknown(),
    }))
    .mutation(async ({ input }) => {
      const existing = await db
        .select()
        .from(settings)
        .where(eq(settings.key, input.key))
        .limit(1)

      if (existing.length > 0) {
        await db
          .update(settings)
          .set({
            value: input.value as string,
            updatedAt: new Date(),
          })
          .where(eq(settings.key, input.key))
      } else {
        await db.insert(settings).values({
          key: input.key,
          value: input.value as string,
          updatedAt: new Date(),
        })
      }

      return { success: true }
    }),

  // Set multiple settings (admin only)
  setMany: adminProcedure
    .input(z.record(z.string(), z.unknown()))
    .mutation(async ({ input }) => {
      for (const [key, value] of Object.entries(input)) {
        const existing = await db
          .select()
          .from(settings)
          .where(eq(settings.key, key))
          .limit(1)

        if (existing.length > 0) {
          await db
            .update(settings)
            .set({
              value: value as string,
              updatedAt: new Date(),
            })
            .where(eq(settings.key, key))
        } else {
          await db.insert(settings).values({
            key,
            value: value as string,
            updatedAt: new Date(),
          })
        }
      }

      return { success: true }
    }),

  // Delete a setting (admin only)
  delete: adminProcedure
    .input(z.string())
    .mutation(async ({ input }) => {
      await db.delete(settings).where(eq(settings.key, input))
      return { success: true }
    }),

  // Get public settings (accessible without login)
  getPublic: publicProcedure.query(async () => {
    const results = await db.select().from(settings).where(inArray(settings.key, PUBLIC_KEYS))

    const settingsMap: Record<string, unknown> = {}
    results.forEach(s => {
      settingsMap[s.key] = s.value
    })

    return {
      appName: settingsMap.appName ?? null,
      logoUrl: settingsMap.logoUrl ?? null,
      registrationEnabled: settingsMap.registrationEnabled !== false,
    }
  }),
})
