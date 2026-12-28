import assert from 'node:assert/strict'
import { request } from 'node:http'
import { get as getSecure, type RequestOptions } from 'node:https'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { after, test } from 'node:test'
import { createTestKit, TEST_PASSWORD } from '../src/index.ts'
import { open, until } from './help.ts'

const app = await open()
after(() => app.close())
const port = Number(new URL(app.url).port)

const ask = (path: string, headers: Record<string, string>, method = 'GET') =>
  new Promise<number>((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, path, method, headers }, (response) => {
      response.resume()
      resolve(response.statusCode!)
    })
    call.on('error', reject).end(method === 'GET' ? undefined : '{}')
  })

test('listens only on this computer', async () => {
  const outside = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .find(({ internal, family }) => !internal && family === 'IPv4')
  if (!outside) return
  const reached = await new Promise<boolean>((resolve) => {
    const socket = connect({ host: outside.address, port, timeout: 1000 })
    const end = (answer: boolean) => {
      socket.destroy()
      resolve(answer)
    }
    socket.on('connect', () => end(true))
    socket.on('error', () => end(false))
    socket.on('timeout', () => end(false))
  })
  assert.equal(reached, false)
})

test('keeps other websites away', async () => {
  const json = { 'content-type': 'application/json' }
  assert.equal(await ask('/_/state', { host: 'site.example.com' }), 403)
  assert.equal(await ask('/_/state', { origin: 'https://site.example.com' }), 403)
  assert.equal(await ask('/_/reset', { ...json, origin: 'https://site.example.com' }, 'POST'), 403)
  assert.equal(await ask('/nfse', { ...json, origin: 'https://site.example.com' }, 'POST'), 403)
  assert.equal(await ask('/_/reset', { 'content-type': 'text/plain' }, 'POST'), 415)
  assert.equal(await ask('/_/state', { host: `localhost:${port}` }), 200)
})

test('serves the panel and nothing else from the disk', async () => {
  const page = await (await fetch(app.url)).text()
  const used = [...page.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(([, path = '']) => path)
  assert.ok(used.length > 5)
  for (const path of ['/', ...used]) assert.equal(await ask(path, {}), 200, path)
  for (const path of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/%zz']) {
    assert.ok((await ask(path, {})) >= 400, path)
  }
})

test('refuses a body that is too big or that is not JSON', async () => {
  const big = await fetch(`${app.url}/nfse`, { method: 'POST', body: 'x'.repeat(3_000_000) })
  assert.equal(big.status, 413)
  const broken = await fetch(`${app.url}/nfse`, { method: 'POST', body: '{' })
  assert.ok(broken.status >= 400 && broken.status < 500)
})

test('the buttons of the panel issue and cancel through the real path', async () => {
  const { body } = await app.post('/_/sample', {})
  const issued = await app.post('/SefinNacional/nfse', { dpsXmlGZipB64: body['packed'] })
  assert.equal(issued.status, 201)
  const key = issued.body.chaveAcesso
  const request = await app.post('/_/sample-cancellation', { key })
  const cancelled = await app.post(`/SefinNacional/nfse/${key}/eventos`, {
    pedidoRegistroEventoXmlGZipB64: request.body['packed'],
  })
  assert.equal(cancelled.status, 201)

  const xml = await (await fetch(`${app.url}/_/xml/${key}`)).text()
  assert.match(xml, /certificado oculto/)
  assert.doesNotMatch(xml, /<X509Certificate>MII/)
})

test('the panel state has no XML, no certificate and no key', async () => {
  const text = JSON.stringify((await app.call('/_/state')).body)
  assert.doesNotMatch(text, /X509|MII[A-Za-z0-9+/]{20}|PRIVATE KEY|<DPS/)
})

test('the panel is told about every change', async () => {
  const controller = new AbortController()
  const response = await fetch(`${app.url}/_/events`, { signal: controller.signal })
  let text = ''
  const reading = (async () => {
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) text += chunk
  })().catch(() => undefined)
  await app.post('/_/failure', { name: 'limite', times: 'sempre', seconds: 5 })
  await until(() => text.includes('"limite","times":"sempre"') || /"name":"limite"/.test(text))
  assert.equal((await app.post('/_/failure', { name: 'inventada' })).status, 400)
  await app.post('/_/failure', { name: null })
  controller.abort()
  await reading
})

test('HTTPS asks for a client certificate and never keeps it', async () => {
  const secure = await open({ https: true, httpsPort: 0 })
  const kit = createTestKit()
  const url = new URL(secure.httpsUrl!)
  const get = (options: RequestOptions) =>
    new Promise<number>((resolve, reject) => {
      const { port, hostname } = url
      const path = `/SefinNacional/dps/DPS${'1'.repeat(42)}`
      const ca = secure.certificates!.authority
      getSecure({ port, hostname, path, ca, agent: false, ...options }, (response) => {
        response.resume()
        resolve(response.statusCode!)
      }).on('error', reject)
    })
  assert.equal(await get({}), 401)
  assert.equal(await get({ pfx: kit.company.pfx, passphrase: TEST_PASSWORD }), 404)
  assert.equal(await get({ cert: kit.company.certificate, key: kit.company.key }), 404)
  await assert.rejects(get({ ca: kit.authority }))
  // Two test authorities have the same name, and the right one must be found in any order.
  const { authority } = secure.certificates!
  assert.equal(await get({ ca: [kit.authority, authority] }), 401)
  assert.equal(await get({ ca: [authority, kit.authority] }), 401)
  await secure.close()
})
