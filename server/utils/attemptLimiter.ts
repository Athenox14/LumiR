/**
 * Plafonne les échecs par clé sur une fenêtre glissante. Seuls les échecs comptent :
 * un utilisateur qui se connecte normalement n'est jamais freiné.
 * ponytail: en mémoire, donc par processus et remis à zéro au redémarrage ; passer
 * par la base si LumiR tourne un jour à plusieurs instances.
 */
export function createAttemptLimiter(maxFailures: number, windowMs: number, maxKeys = 10_000) {
  const failures = new Map<string, { count: number; since: number }>()

  return {
    isBlocked(key: string, now = Date.now()): boolean {
      const entry = failures.get(key)
      if (!entry) return false
      if (now - entry.since >= windowMs) {
        failures.delete(key)
        return false
      }
      return entry.count >= maxFailures
    },
    recordFailure(key: string, now = Date.now()): void {
      const entry = failures.get(key)
      if (entry && now - entry.since < windowMs) {
        entry.count++
        return
      }
      // Mémoire bornée : la plus ancienne clé cède sa place.
      if (failures.size >= maxKeys) failures.delete(failures.keys().next().value!)
      failures.delete(key)
      failures.set(key, { count: 1, since: now })
    },
    reset(key: string): void {
      failures.delete(key)
    },
  }
}
