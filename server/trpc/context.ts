import type { H3Event } from 'h3'
import { db } from '../db'
import { recordUserActivity } from '../utils/activityTracker'
import { getCurrentUser, type User } from '../utils/currentUser'

export type { User }

export interface Context {
  event: H3Event
  user: User | null
  db: typeof db
}

export async function createContext(event: H3Event): Promise<Context> {
  let user: User | null = null

  try {
    user = await getCurrentUser(event)
    if (user) {
      // Track user activity for auto-update system
      recordUserActivity(user.id)
    }
  } catch {
    // No session, user remains null
  }

  return {
    event,
    user,
    db,
  }
}
