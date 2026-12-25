import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createSecureContext } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { until } from './help.ts'

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const folder = mkdtempSync(join(tmpdir(), 'notinha-'))
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))

function run(...args: string[]) {
  const env = { ...process.env, CI: '1' }
  const child = spawn(process.execPath, [CLI, ...args], { env, cwd: folder })
  const result = { out: '', code: undefined as number | null | undefined }
  child.stdout.on('data', (chunk: Buffer) => (result.out += chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => (result.out += chunk.toString()))
  const done = once(child, 'close').then(([code]) => {
    result.code = code as number | null
    return result
  })
  return { child, result, done }
}

test('creates a test certificate once and turns on with it in HTTPS', async () => {
  const created = await run('certificado', '--cnpj', '12.ABC.345/01DE-35').done
  assert.equal(created.code, 0, created.out)
  assert.match(created.out, /12ABC34501DE35/)
  const files = readdirSync(join(folder, 'notinha-certificados'))
  assert.ok(files.includes('.gitignore'))
  const pfx = readFileSync(join(folder, 'notinha-certificados', 'empresa.pfx'))
  assert.ok(createSecureContext({ pfx, passphrase: 'notinha' }))

  const { child, result, done } = run('--porta', '0', '--https', '--falha', 'limite')
  await until(() => result.out.includes('Ctrl+C') || result.code !== undefined, 60_000)
  assert.match(result.out, /Painel +http:\/\/localhost:\d+/)
  assert.match(result.out, /https:\/\/localhost:\d+\/SefinNacional/)
  assert.match(result.out, /limite, 1x/)
  assert.match(result.out, /valor fiscal/)
  child.kill('SIGTERM')
  // On Windows a program cannot ask another one to finish: kill() ends it at once, with no code.
  assert.equal((await done).code, process.platform === 'win32' ? null : 0)
})

test('explains wrong usage', async () => {
  const cases: [string[], RegExp][] = [
    [['--portaa', '1'], /--portaa/],
    [['--porta', 'abc'], /número de 0 a 65535/],
    [['--falha', 'inventada'], /sem-resposta/],
    [['--vezes', '0'], /--vezes/],
    [['--iss', '6'], /--iss/],
    [['liga'], /Não conheço o comando "liga"/],
    [['--cnpj', '11222333000181'], /só vale no comando certificado/],
    [['certificado', '--cnpj', '11222333000180'], /não é válido/],
  ]
  const results = await Promise.all(cases.map(([args]) => run(...args).done))
  results.forEach(({ code, out }, index) => {
    assert.equal(code, 2, out)
    assert.match(out, cases[index]![1])
  })
})
