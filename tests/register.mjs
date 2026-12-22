// Laisse Node charger les sources TypeScript du serveur, dont les imports n'ont pas
// d'extension (c'est Nitro qui les résout d'ordinaire).
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL && !context.parentURL.includes('/node_modules/')) {
      for (const suffix of ['', '.ts', '/index.ts']) {
        try {
          return nextResolve(specifier + suffix, context)
        } catch { /* suffixe suivant */ }
      }
    }
    return nextResolve(specifier, context)
  },
})
