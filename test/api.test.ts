import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createCancellation, createDps } from '../src/index.ts'
import { isAccessKey } from '../src/ids.ts'
import { checkSignature } from '../src/signature.ts'
import { find, parseXml, read } from '../src/xml.ts'
import { codes, open, packed, unpacked } from './help.ts'

const app = await open()
after(() => app.close())

test('issues, finds and cancels an invoice', async () => {
  const issued = await app.issue({ number: 1, cnpj: '12ABC34501DE35' })
  assert.equal(issued.status, 201)
  const { chaveAcesso: key, idDps } = issued.body
  assert.ok(isAccessKey(key))
  assert.ok(key.includes('12ABC34501DE35'))

  const root = parseXml(unpacked(issued.body.nfseXmlGZipB64))
  assert.equal(root.local, 'NFSe')
  assert.match(read(root, 'infNFSe/xOutInf'), /SEM VALOR FISCAL/i)
  assert.equal(checkSignature(root, find(root, 'infNFSe')!).problem, undefined)

  const found = await app.call(`/SefinNacional/nfse/${key}`)
  assert.equal(found.status, 200)
  assert.equal(found.body.nfseXmlGZipB64, issued.body.nfseXmlGZipB64)
  assert.equal((await app.call(`/SefinNacional/dps/${idDps}`)).body.chaveAcesso, key)
  assert.equal((await app.call(`/SefinNacional/dps/${idDps}`, { method: 'HEAD' })).status, 200)
  assert.equal((await app.call(`/SefinNacional/nfse/${key}/eventos`)).status, 404)

  const cancelled = await app.cancel(key)
  assert.equal(cancelled.status, 201)
  const event = parseXml(unpacked(cancelled.body.eventoXmlGZipB64))
  assert.equal(event.local, 'evento')
  for (const path of ['', '/101101', '/101101/1']) {
    assert.equal((await app.call(`/SefinNacional/nfse/${key}/eventos${path}`)).status, 200)
  }
  assert.deepEqual(codes(await app.cancel(key)), ['E0840'])
  assert.equal(app.simulator.invoices.get(key)!.status, 'cancelled')
})

test('answers with and without the prefixes that the clients use', async () => {
  const body = (number: number) => ({ dpsXmlGZipB64: packed(createDps({ number })) })
  assert.equal((await app.post('/nfse', body(20))).status, 201)
  assert.equal((await app.post('/SefinNacional/v2/nfse', body(21))).status, 201)
})

test('the same DPS does not become a second invoice', async () => {
  const first = await app.issue({ number: 30 })
  const second = await app.issue({ number: 30 })
  assert.equal(second.status, 400)
  assert.deepEqual(codes(second), ['E0014'])
  assert.match(second.body.erros[0]!.complemento, new RegExp(first.body.chaveAcesso))
})

test('replaces an invoice', async () => {
  const { chaveAcesso: old } = (await app.issue({ number: 40 })).body
  const { chaveAcesso: key } = (await app.issue({ number: 41, replaces: old })).body
  const replaced = app.simulator.invoices.get(old)!
  assert.equal(replaced.status, 'cancelled')
  assert.equal(replaced.replacedBy, key)
  assert.equal((await app.call(`/nfse/${old}/eventos/105102/1`)).status, 200)
  assert.deepEqual(codes(await app.issue({ number: 42, replaces: old })), ['E0046'])
})

test('explains what is wrong with what arrives', async () => {
  const xml = createDps({ number: 50 })
  const cases: [string | undefined, unknown][] = [
    ['E0006', packed(xml.replace('<tpAmb>2', '<tpAmb>1'))],
    ['E0717', packed(xml.replace(/<Signature[\s\S]*<\/Signature>/, ''))],
    ['E1235', packed(xml.replace('<serie>1</serie>', ''))],
    ['E1235', packed(xml.replace('versao="1.02"', 'versao="9.99"'))],
    ['E1226', packed('<DPS>')],
    ['E1229', packed(xml.replace('UTF-8', 'ISO-8859-1'))],
    ['E1242', packed('<outro xmlns="http://www.sped.fazenda.gov.br/nfse"/>')],
  ]
  for (const [code, content] of cases) {
    const answer = await app.post('/nfse', { dpsXmlGZipB64: content })
    assert.equal(answer.status, 400)
    assert.ok(codes(answer).includes(code), `${code}: ${JSON.stringify(answer.body.erros)}`)
    for (const { descricao, complemento } of answer.body.erros) assert.ok(descricao && complemento)
  }
  for (const content of [
    undefined,
    7,
    'não é base64',
    Buffer.from('sem gzip').toString('base64'),
  ]) {
    assert.equal((await app.post('/nfse', { dpsXmlGZipB64: content })).status, 400)
  }
  assert.equal(app.simulator.keyOf('DPS355030821122233300018100001000000000000050'), undefined)
})

test('refuses a cancellation from someone else or of an unknown invoice', async () => {
  const { chaveAcesso: key } = (await app.issue({ number: 60 })).body
  const other = createCancellation({ key, cnpj: '12ABC34501DE35' })
  assert.deepEqual(codes(await app.cancel(key, other)), ['E0813'])
  const last = String((Number(key[30]) + 1) % 10)
  const unknown = key.slice(0, 30) + last + key.slice(31)
  assert.deepEqual(codes(await app.cancel(unknown)), ['E1831'])
  const production = createCancellation({ key }).replace('<tpAmb>2', '<tpAmb>1')
  assert.ok(codes(await app.cancel(key, production)).includes('E1845'))
  assert.equal(app.simulator.invoices.get(key)!.status, 'valid')
})

test('distributes invoices and events in the order they happened', async () => {
  const { body } = await app.call('/contribuintes/DFe/0?cnpjConsulta=12ABC34501DE35')
  const lot = body['LoteDFe'] as Record<string, string>[]
  assert.deepEqual(
    lot.map((item) => item['TipoDocumento']),
    ['NFSE', 'EVENTO'],
  )
  assert.equal(parseXml(unpacked(lot[0]!['ArquivoXml'])).local, 'NFSe')
  const events = await app.call(`/contribuintes/NFSe/${lot[0]!['ChaveAcesso']}/Eventos`)
  assert.equal(events.status, 200)
  assert.equal((await app.call('/contribuintes/DFe/99999')).status, 404)
})

test('says what it does not simulate and what it does not find', async () => {
  assert.equal((await app.call('/parametrizacao/3550308/convenio')).status, 501)
  assert.equal((await app.call('/SefinNacional/nfse/123')).status, 400)
  assert.equal((await app.call(`/SefinNacional/dps/DPS${'1'.repeat(42)}`)).status, 404)
  assert.equal((await app.call('/qualquer')).status, 404)
})
