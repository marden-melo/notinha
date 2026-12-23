import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDps, type FailureName } from '../src/index.ts'
import { codes, open, packed, until } from './help.ts'

const issueInto = (app: Awaited<ReturnType<typeof open>>, number: number) =>
  app.issue({ number, description: 'A mesma venda' })

test('the answer never arrives: a new number gives two invoices, a query gives one', async () => {
  const app = await open({ failure: 'sem-resposta' })
  await assert.rejects(issueInto(app, 1))
  assert.deepEqual(app.verdicts(), ['lost'])
  assert.equal(app.simulator.exchanges.length, 1)

  const [{ dpsId } = { dpsId: '' }] = app.simulator.invoices.values()
  assert.equal((await app.call(`/SefinNacional/dps/${dpsId}`)).status, 200)
  await until(() => app.verdicts()[0] === 'ok')

  app.simulator.reset()
  app.simulator.fail('sem-resposta')
  await assert.rejects(issueInto(app, 1))
  assert.equal((await issueInto(app, 2)).status, 201)
  assert.deepEqual(app.verdicts(), ['twice'])
  await app.close()
})

test('error 500 after issuing also loses the invoice', async () => {
  const app = await open({ failure: 'erro-500' })
  assert.equal((await issueInto(app, 1)).status, 500)
  assert.equal(app.simulator.invoices.size, 1)
  assert.deepEqual(app.verdicts(), ['lost'])
  await app.close()
})

test('a slow answer arrives if the client waits, and is lost if it gives up', async () => {
  const app = await open({ failure: 'lenta', seconds: 0.2 })
  const started = Date.now()
  assert.equal((await issueInto(app, 1)).status, 201)
  assert.ok(Date.now() - started >= 190)
  await until(() => app.verdicts()[0] === 'ok')

  app.simulator.reset()
  app.simulator.fail('lenta', { seconds: 60 })
  const controller = new AbortController()
  const call = fetch(`${app.url}/nfse`, {
    method: 'POST',
    signal: controller.signal,
    body: JSON.stringify({ dpsXmlGZipB64: packed(createDps()) }),
  })
  await until(() => app.simulator.invoices.size === 1)
  controller.abort()
  await assert.rejects(call)
  await until(() => app.simulator.exchanges.some(({ summary }) => summary.includes('desistiu')))
  assert.deepEqual(app.verdicts(), ['lost'])
  await app.close()
})

test('out of service and rate limit issue nothing', async () => {
  const app = await open({ failure: 'fora-do-ar' })
  assert.equal((await issueInto(app, 1)).status, 503)
  app.simulator.fail('limite', { seconds: 7 })
  const limited = await issueInto(app, 1)
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '7')
  assert.equal(app.simulator.invoices.size, 0)
  assert.deepEqual(app.verdicts(), ['none'])
  assert.equal((await issueInto(app, 1)).status, 201)
  await until(() => app.verdicts()[0] === 'ok')
  await app.close()
})

test('a DPS reported as used has an invoice behind it', async () => {
  const app = await open({ failure: 'duplicada' })
  const answer = await issueInto(app, 1)
  assert.deepEqual(codes(answer), ['E0014'])
  assert.deepEqual(app.verdicts(), ['lost'])
  await app.close()
})

test('a refused cancellation leaves the invoice valid, a lost one does not', async () => {
  const app = await open()
  const { chaveAcesso: key } = (await issueInto(app, 1)).body
  const invoice = app.simulator.invoices.get(key)!
  app.simulator.fail('cancelamento-recusado')
  assert.deepEqual(codes(await app.cancel(key)), ['E0822'])
  assert.deepEqual([invoice.status, invoice.cancellation], ['valid', 'refused'])

  app.simulator.fail('sem-resposta')
  await assert.rejects(app.cancel(key))
  assert.deepEqual([invoice.status, invoice.cancellation], ['cancelled', 'lost'])
  assert.deepEqual(codes(await app.cancel(key)), ['E0840'])
  await until(() => invoice.cancellation === 'done')
  await app.close()
})

test('a failure lasts as many requests as asked and can be turned off', async () => {
  const app = await open()
  app.simulator.fail('erro-500', { times: 2 })
  const statuses = []
  for (const number of [1, 2, 3]) {
    statuses.push((await app.issue({ number, amount: number })).status)
  }
  assert.deepEqual(statuses, [500, 500, 201])
  app.simulator.fail('erro-500', { times: Infinity })
  app.simulator.heal()
  assert.equal((await app.issue({ number: 4, amount: 4 })).status, 201)
  assert.throws(() => app.simulator.fail('inventada' as FailureName))
  await app.close()
})
