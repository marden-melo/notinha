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
