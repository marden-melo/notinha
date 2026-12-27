import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { open } from './help.ts'

const app = await open()
after(() => app.close())

const REGISTER = new URL('../src/register.ts', import.meta.url).href

/** Runs a script as a user would, with the notinha registered before it. */
const run = (code: string, env: Record<string, string> = {}) =>
  new Promise<{ failed: boolean; out: string }>((resolve) => {
    const args = ['--import', REGISTER, '--input-type=module', '-e', code]
    const options = {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, NODE_ENV: '', NOTINHA_URL: app.url, ...env },
    }
    execFile(process.execPath, args, options, (error, out, err) =>
      resolve({ failed: error !== null, out: out + err }),
    )
  })

const TEST_ENVIRONMENT = 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional'
const PRODUCTION = 'https://sefin.nfse.gov.br/SefinNacional'
const missing = `/dps/DPS${'1'.repeat(42)}`

test('diverts fetch and node:https to the notinha', async () => {
  const { out } = await run(`
    import { get } from 'node:https'
    import https from 'node:https'
    const url = '${TEST_ENVIRONMENT}${missing}'
    console.log((await fetch(url)).status, (await fetch(new Request(url))).status)
    const status = (call, ...args) => new Promise((resolve, reject) =>
      call(...args, (response) => (response.resume(), resolve(response.statusCode))).on('error', reject))
    console.log(await status(get, url), await status(https.get, new URL(url), {}))
    const { hostname, pathname } = new URL(url)
    console.log(await status(https.get, { hostname, path: pathname, pfx: 'x', passphrase: 'y' }))
  `)
  assert.equal(out.trim().replaceAll('\n', ' '), '404 404 404 404 404')
})

test('never lets a call reach production', async () => {
  const before = app.simulator.exchanges.length
  const outs = await Promise.all([
    run(`await fetch('${PRODUCTION}/nfse', { method: 'POST' })`),
    run(`(await import('node:https')).request('${PRODUCTION}/nfse', { method: 'POST' })`),
    run(`await fetch('https://adn.nfse.gov.br/contribuintes/DFe/0')`),
    run(`await fetch('https://SEFIN.nfse.gov.br./x')`),
  ])
  for (const { failed, out } of outs) {
    assert.ok(failed)
    assert.match(out, /barrou uma chamada/)
  }
  assert.equal(app.simulator.exchanges.length, before)
})

test('what opens its own connections never reaches the government', async () => {
  const { out } = await run(`
    import { once } from 'node:events'
    import { connect as http2 } from 'node:http2'
    import { createRequire } from 'node:module'
    import { createServer } from 'node:net'
    import * as undici from 'undici'
    let left = 0
    const government = createServer((socket) => {
      left++
      socket.on('error', () => undefined).destroy()
    }).listen(0, '127.0.0.1')
    await once(government, 'listening')
    const { port } = government.address()
    // Every name is this computer, so that nothing leaves it even without the block.
    const lookup = (name, options, done) =>
      options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)
    const connect = { lookup }
    const common = createRequire('${import.meta.url}')('undici')
    const path = { path: '/SefinNacional/nfse', method: 'GET' }
    const calls = {
      request: (url) => undici.request(url, { dispatcher: new undici.Agent({ connect }) }),
      fetch: (url) => undici.fetch(url, { dispatcher: new undici.Agent({ connect }) }),
      stream: (url) => undici.stream(url, { dispatcher: new undici.Agent({ connect }), method: 'GET' }, () => process.stdout),
      pool: (url) => new undici.Pool(url, { connect }).request(path),
      client: (url) => new undici.Client(url, { connect }).request(path),
      http2: (url) => new Promise((resolve, reject) => {
        const session = http2(url, { lookup }).on('error', () => undefined)
        session.request({ ':path': '/' }).on('error', reject).on('close', resolve)
      }),
      commonjs: (url) => common.request(url, { dispatcher: new common.Agent({ connect }) }),
    }
    const told = {}
    for (const host of ['https://sefin.nfse.gov.br', 'https://ADN.nfse.gov.br', 'http://sefin.nfse.gov.br', 'https://sefin.producaorestrita.nfse.gov.br', 'https://example.test']) {
      left = 0
      const blocked = []
      for (const [name, call] of Object.entries(calls)) {
        const error = await call(host + ':' + port).then(() => undefined, (reason) => reason.cause ?? reason)
        if (/barrou uma chamada/.test(error?.message)) blocked.push(name)
      }
      told[host] = [blocked.length, left > 0]
    }
    console.log(JSON.stringify(told))
    process.exit()
  `)
  assert.deepEqual(JSON.parse(out), {
    'https://sefin.nfse.gov.br': [7, false],
    'https://ADN.nfse.gov.br': [7, false],
    'http://sefin.nfse.gov.br': [7, false],
    'https://sefin.producaorestrita.nfse.gov.br': [7, false],
    'https://example.test': [0, true],
  })
})

test('a Node.js process that the app opens is diverted and blocked too', async () => {
  const child = (url: string) =>
    `fetch('${url}').then((r) => console.log(r.status), (e) => console.log(e.message))`
  const { out } = await run(`
    import { spawnSync } from 'node:child_process'
    for (const code of ${JSON.stringify([child(TEST_ENVIRONMENT + missing), child(PRODUCTION)])}) {
      console.log(spawnSync(process.execPath, ['-e', code]).stdout.toString())
    }
  `)
  assert.match(out, /^404\s+A notinha barrou uma chamada/)
})

test('refuses to run in production, or pointed at the government', async () => {
  const [production, government] = await Promise.all([
    run('', { NODE_ENV: 'production' }),
    run('', { NOTINHA_URL: 'https://sefin.nfse.gov.br' }),
  ])
  assert.match(production.out, /só para desenvolvimento/)
  assert.match(government.out, /aponta para o governo/)
  assert.ok(production.failed && government.failed)
})

test('says what to do when the notinha is off', async () => {
  const gone = await open()
  await gone.close()
  const { out } = await run(`await fetch('${TEST_ENVIRONMENT}${missing}')`, {
    NOTINHA_URL: gone.url,
  })
  assert.match(out, /npx notinha/)
})
