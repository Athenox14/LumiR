import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { users } from '../db/schema'

export interface User {
  id: string
  email: string
  displayName: string
  role: 'super_admin' | 'admin' | 'user'
  permissions: string[] | null
}

/**
 * Utilisateur de la session, relu en base. Le cookie vit 30 jours et porte une copie
 * du rôle : s'y fier laisserait ses droits à un compte supprimé ou rétrogradé.
 */
export async function getCurrentUser(event: H3Event): Promise<User | null> {
  const session = await getUserSession(event)
  const id = (session?.user as { id?: string } | undefined)?.id
  if (!id) return null

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      permissions: users.permissions,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1)

  return (user as User | undefined) ?? null
}

/** Pour les routes hors tRPC réservées aux comptes connectés. */
export async function requireUser(event: H3Event): Promise<User> {
  const user = await getCurrentUser(event)
  if (!user) throw createError({ statusCode: 401, message: 'Unauthorized' })
  return user
}

/** Pour les routes hors tRPC réservées aux administrateurs. */
export async function requireAdmin(event: H3Event): Promise<User> {
  const user = await getCurrentUser(event)
  if (user?.role !== 'admin' && user?.role !== 'super_admin') {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }
  return user
}
