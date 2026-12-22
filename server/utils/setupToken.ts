import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Jeton d'installation : prouve que la personne qui crée le premier compte
 * administre bien le serveur. `LUMIR_SETUP_TOKEN` s'il est fourni, sinon un jeton
 * tiré au démarrage et écrit dans les journaux tant qu'aucun compte n'existe.
 */
const configuredToken = process.env.LUMIR_SETUP_TOKEN?.trim()
const setupToken = configuredToken || randomBytes(16).toString('hex')

const digest = (value: string) => createHash('sha256').update(value).digest()

/** Comparaison à temps constant ; le condensat égalise les longueurs. */
export function isSetupToken(candidate: string | undefined): boolean {
  return !!candidate && timingSafeEqual(digest(candidate.trim()), digest(setupToken))
}

export function announceSetupToken(): void {
  if (configuredToken) {
    console.log('[Setup] No account yet: open /setup and use the token from LUMIR_SETUP_TOKEN')
    return
  }
  // Pas console.log : serverLogger en garde une copie, jointe aux rapports de bug.
  process.stdout.write(`[Setup] No account yet: open /setup and use this setup token: ${setupToken}\n`)
}
