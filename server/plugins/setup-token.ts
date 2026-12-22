import { db } from '../db'
import { users } from '../db/schema'
import { announceSetupToken } from '../utils/setupToken'

// Chargé après database.ts (ordre alphabétique) : les tables existent déjà.
export default defineNitroPlugin(() => {
  if (!db.select({ id: users.id }).from(users).limit(1).get()) announceSetupToken()
})
