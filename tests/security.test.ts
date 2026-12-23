import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, beforeEach, test } from 'node:test'
import bcrypt from 'bcryptjs'

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'lumir-')), 'test.db')
process.env.LUMIR_SETUP_TOKEN = 'jeton-de-test'

// Fonctions que Nitro fournit globalement. La session est portée par le faux évènement.
Object.assign(globalThis, {
  setUserSession: async (event: any, session: unknown) => { event.session = session },
  getUserSession: async (event: any) => event.session ?? {},
  clearUserSession: async () => {},
  createError: (e: any) => Object.assign(new Error(e.message ?? e.statusMessage), e),
  defineEventHandler: (handler: unknown) => handler,
})

let db: any, schema: any, createContext: any, routers: any

before(async () => {
  const module = await import('../server/db')
  module.initializeDatabase()
  db = module.db
  schema = await import('../server/db/schema')
  createContext = (await import('../server/trpc/context')).createContext
  routers = {
    auth: (await import('../server/trpc/routers/auth')).authRouter,
    users: (await import('../server/trpc/routers/users')).usersRouter,
    settings: (await import('../server/trpc/routers/settings')).settingsRouter,
  }
})

beforeEach(async () => {
  await db.delete(schema.users)
})

const as = async (router: string, session?: { id: string; role: string }) =>
  routers[router].createCaller(await createContext({ session: { user: session } }))

async function addUser(id: string, role: string) {
  await db.insert(schema.users).values({
    id, role, email: `${id}@test.fr`, displayName: id, passwordHash: bcrypt.hashSync('motdepasse', 4),
    createdAt: new Date(), updatedAt: new Date(),
  })
  return { id, role }
}

const account = (n: number, setupToken?: string) =>
  ({ email: `a${n}@test.fr`, password: 'motdepasse', displayName: `compte${n}`, setupToken })

test('le premier compte exige le jeton, un seul administrateur est créé', async () => {
  const auth = await as('auth')
  await assert.rejects(auth.register(account(1)), { code: 'FORBIDDEN' })
  await assert.rejects(auth.register(account(1, 'faux')), { code: 'FORBIDDEN' })
  assert.equal((await db.select().from(schema.users)).length, 0)

  await Promise.allSettled([1, 2, 3].map(n => auth.register(account(n, 'jeton-de-test'))))
  const admins = (await db.select().from(schema.users)).filter((u: any) => u.role === 'super_admin')
  assert.equal(admins.length, 1)

  const { user } = await auth.register(account(9))
  assert.equal(user.role, 'user', "l'inscription ordinaire se passe de jeton")
})

test("les essais de jeton d'installation sont limités", async () => {
  const auth = await as('auth')
  for (let i = 0; i < 10; i++) await auth.register(account(1, 'faux')).catch(() => {})
  await assert.rejects(auth.register(account(1, 'jeton-de-test')), { code: 'TOO_MANY_REQUESTS' })
})

test('les essais de mot de passe sont limités par compte', async () => {
  await addUser('ana', 'user')
  await addUser('leo', 'user')
  const auth = await as('auth')
  for (let i = 0; i < 20; i++) await auth.login({ identifier: 'ana', password: 'x' }).catch(() => {})
  await assert.rejects(auth.login({ identifier: 'ANA@test.fr', password: 'motdepasse' }), { code: 'TOO_MANY_REQUESTS' })
  assert.equal((await auth.login({ identifier: 'leo', password: 'motdepasse' })).user.id, 'leo')
})

test("un admin ne modifie pas un autre admin, mais son propre compte et les utilisateurs oui", async () => {
  const root = await addUser('root', 'super_admin')
  const a = await addUser('a', 'admin')
  await addUser('b', 'admin')
  await addUser('u', 'user')
  const users = await as('users', a)
  await assert.rejects(users.update({ id: 'b', password: 'nouveau-mdp' }), { code: 'FORBIDDEN' })
  assert.ok(await users.update({ id: 'a', displayName: 'moi' }))
  assert.ok(await users.update({ id: 'u', displayName: 'toi' }))
  assert.ok(await (await as('users', root)).update({ id: 'b', displayName: 'lui' }))
})

test("les clés d'API ne sortent que pour un admin", async () => {
  const u = await addUser('u', 'user')
  const a = await addUser('a', 'admin')
  const admin = await as('settings', a)
  await admin.setMany({ 'tmdbApiKey': 'secret', 'plugin.demo.enabled': true })
  const keys = ['tmdbApiKey', 'plugin.demo.enabled']
  const user = await as('settings', u)
  assert.equal(await user.get('tmdbApiKey'), null)
  assert.deepEqual(await user.getMany(keys), { 'plugin.demo.enabled': true })
  assert.deepEqual(await admin.getMany(keys), { 'tmdbApiKey': 'secret', 'plugin.demo.enabled': true })
})

test('le rôle est relu en base, pas dans le cookie', async () => {
  await addUser('ex', 'user')
  await assert.rejects((await as('settings', { id: 'ex', role: 'admin' })).getAll(), { code: 'FORBIDDEN' })
  await assert.rejects((await as('settings', { id: 'supprime', role: 'admin' })).getAll(), { code: 'UNAUTHORIZED' })
})

test("le relais n'atteint aucune adresse interne", async () => {
  const { isInternalAddress, safeGet } = await import('../server/utils/safeRequest')
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '224.0.0.1', '::1', '::ffff:7f00:1', '::ffff:10.0.0.1',
    '64:ff9b::a00:1', '64:ff9b::10.0.0.1', 'fd00::1', 'fe80::1%eth0', 'x']) assert.ok(isInternalAddress(ip), ip)
  for (const ip of ['1.1.1.1', '2606:4700::1111', '64:ff9b::101:101', '::ffff:1.1.1.1']) assert.ok(!isInternalAddress(ip), ip)

  let hits = 0
  const server = http.createServer((_req, res) => { hits++; res.end() }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const { port } = server.address() as any
  for (const host of ['127.0.0.1', '2130706433', '[::ffff:127.0.0.1]', 'localhost', 'localhost.', 'x.localhost'])
    await assert.rejects(safeGet(new URL(`http://${host}:${port}/`), {}), { statusCode: 403 }, host)
  server.close()
  assert.equal(hits, 0)
})

test('une redirection ou un nom qui mène à une adresse interne est refusé', async (t) => {
  const dns = (await import('node:dns')).default
  const { safeGet } = await import('../server/utils/safeRequest')
  t.mock.method(dns, 'lookup', (_h: string, _o: unknown, cb: any) => cb(null, [{ address: '10.0.0.1', family: 4 }]))
  await assert.rejects(safeGet(new URL('http://public.example/'), {}), { statusCode: 403 })

  // Premier saut simulé : un hôte public répond par une redirection vers l'intérieur.
  const get = t.mock.method(http, 'get', (_u: URL, _o: unknown, cb: any) => {
    cb({ statusCode: 302, headers: { location: 'http://127.0.0.1:1/' }, resume() {} })
    return { on() {} }
  })
  await assert.rejects(safeGet(new URL('http://1.1.1.1/'), {}), { statusCode: 403 })
  assert.equal(get.mock.callCount(), 1)
})

test('le relais transmet le média sans le laisser agir comme une page', async (t) => {
  const { id } = await addUser('u', 'user')
  const h3 = await import('h3')
  Object.assign(globalThis, h3, { getUserSession: async (event: any) => event.session ?? { user: { id } } })
  const handler = (await import('../server/api/stream/proxy.get')).default as any
  const { Readable } = await import('node:stream')
  t.mock.method(http, 'get', (_u: URL, options: any, cb: any) => {
    const body = Object.assign(Readable.from(['0123']), {
      statusCode: options.headers.Range ? 206 : 200,
      headers: { 'content-type': 'image/svg+xml', 'content-length': '4', 'content-range': 'bytes 0-3/9' },
    })
    cb(body)
    return { on() {} }
  })
  const server = http.createServer(h3.toNodeListener(h3.createApp().use(h3.eventHandler(handler)))).listen(0, '127.0.0.1')
  t.after(() => { server.closeAllConnections(); server.close() })
  await new Promise(resolve => server.once('listening', resolve))
  const url = `http://127.0.0.1:${(server.address() as any).port}/?url=${encodeURIComponent('http://1.1.1.1/a')}`
  const response = await fetch(url, { headers: { range: 'bytes=0-3' } })
  assert.equal(response.status, 206)
  assert.equal(await response.text(), '0123')
  assert.equal(response.headers.get('content-range'), 'bytes 0-3/9')
  assert.match(response.headers.get('content-security-policy') ?? '', /^sandbox/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
})

test('aucune route de lecture ne répond sans session ni adresse signée', async () => {
  const h3 = await import('h3')
  const { id } = await addUser('v', 'user')
  Object.assign(globalThis, h3, {
    defineEventHandler: (handler: unknown) => handler,
    getUserSession: async (event: any) => event.session ?? {},
  })
  const { readdirSync } = await import('node:fs')
  const root = new URL('../server/api/stream/[id]/', import.meta.url)
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(f => f.endsWith('.ts'))
  assert.ok(files.length >= 11)

  const { signedStreamQuery, signPlaylist } = await import('../server/utils/streamAccess')
  const request = (mediaId: string, query = '', session?: unknown) => ({
    path: `/api/stream/${mediaId}/x${query}`, method: 'GET', session,
    context: { params: { id: mediaId, trackIndex: '0', streamIndex: '0', quality: 'original', segment: 'segment-0.ts' } },
    node: { req: { headers: {} }, res: { setHeader() {}, getHeader() {} } },
  }) as any
  const statusOf = async (file: string, event: any) => {
    const handler = (await import(new URL(file.replaceAll('\\', '/').replaceAll('[', '%5B').replaceAll(']', '%5D'), root).href)).default
    return handler(event).then(() => 200, (e: any) => e.statusCode)
  }
  for (const file of files) {
    assert.equal(await statusOf(file, request('m')), 401, file)
    assert.equal(await statusOf(file, request('m', '?st=9999999999999.faux')), 401, file)
  }

  // Média inconnu : 404 montre que l'accès est passé.
  const query = signedStreamQuery('m')
  assert.equal(await statusOf('direct.get.ts', request('m', '', { user: { id } })), 404)
  assert.equal(await statusOf('direct.get.ts', request('m', query)), 404)
  assert.equal(await statusOf('direct.get.ts', request('autre', query)), 401)
  assert.equal(await statusOf('info.get.ts', request('m', query)), 401) // sinon elle se renouvellerait sans fin

  assert.equal(signPlaylist(request('m', query), '#EXTM3U\nsegment-0.ts'), `#EXTM3U\nsegment-0.ts${query}`)
  assert.equal(signPlaylist(request('m'), '#EXTM3U\nsegment-0.ts'), '#EXTM3U\nsegment-0.ts')
})
