import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessKey, completeCnpj, dpsId, isAccessKey, isCnpj, isCpf } from '../src/ids.ts'
import { createDps, type DpsInput } from '../src/index.ts'
import { checkShape } from '../src/layout.ts'
import { checkDps, issuerOf, simplesRate, totals } from '../src/rules.ts'
import { find, parseXml } from '../src/xml.ts'

type Change = [from: string | RegExp, to: string]

const change = (input: DpsInput, changes: Change[]) =>
  changes.reduce((text, [from, to]) => {
    const next = text.replace(from, to)
    assert.notEqual(next, text, `nothing to change in ${String(from)}`)
    return next
  }, createDps(input))

function rejections(input: DpsInput, changes: Change[] = [], now = new Date()) {
  const { layout = '1.02' } = input
  const root = parseXml(change(input, changes))
  assert.deepEqual(checkShape(root, layout).problems, [])
  const context = { layout, now, defaultRate: 5, statusOf: () => undefined, keyOf: () => undefined }
  return checkDps(find(root, 'infDPS')!, context)
}

const codesOf = (...args: Parameters<typeof rejections>) =>
  rejections(...args).map(({ code }) => code)

test('checks documents, with letters too', () => {
  assert.ok(isCnpj('11222333000181'))
  assert.ok(!isCnpj('11222333000180'))
  assert.ok(isCnpj('12ABC34501DE35'))
  assert.ok(!isCnpj('12ABC34501DE36'))
  assert.ok(!isCnpj('00000000000000'))
  assert.equal(completeCnpj('12ABC34501DE'), '12ABC34501DE35')
  assert.ok(isCpf('52998224725'))
  assert.ok(!isCpf('11111111111'))
})

test('builds the DPS id and an access key with 50 positions', () => {
  const issuer = { city: '3550308', document: '12ABC34501DE35' }
  assert.equal(dpsId(issuer, '1', '7'), 'DPS3550308212ABC34501DE3500001000000000000007')
  for (const layout of ['1.01', '1.02'] as const) {
    const key = accessKey({ ...issuer, number: 7, issuedAt: new Date(), series: '1', layout })
    assert.equal(key.length, 50)
    assert.ok(isAccessKey(key), key)
    const last = String((Number(key.at(-1)) + 1) % 10)
    assert.ok(!isAccessKey(key.slice(0, -1) + last))
  }
})

test('accepts the DPS it writes, in both layouts and with every kind of document', () => {
  assert.deepEqual(rejections({}), [])
  assert.deepEqual(rejections({ layout: '1.01' }), [])
  assert.deepEqual(rejections({ cnpj: '12ABC34501DE35' }), [])
  assert.deepEqual(rejections({ ibsCbs: true }), [])
})

test('points at each problem with the official code', () => {
  const cases: [string, DpsInput, Change[]][] = [
    ['E0006', {}, [['<tpAmb>2', '<tpAmb>1']]],
    ['E0004', {}, [['<nDPS>1<', '<nDPS>2<']]],
    ['E0008', { at: new Date(Date.now() + 3_600_000) }, []],
    ['E0010', { series: 50000 }, []],
    ['E0080', { cnpj: '11222333000180' }, []],
    ['E0188', { customer: { document: '11222333000180', name: 'X' } }, []],
    ['E0206', { customer: { document: '52998224724', name: 'X' } }, []],
    [
      'E0162',
      {},
      [
        ['<opSimpNac>3', '<opSimpNac>2'],
        ['<pTotTribSN>6.00</pTotTribSN>', '<indTotTrib>0</indTotTrib>'],
      ],
    ],
    ['E0166', {}, [['<regApTribSN>1</regApTribSN>', '']]],
    ['E0233', {}, [[/<xNome>.*?<\/xNome>/, '']]],
    ['E0241', {}, [['<tpRetISSQN>1', '<tpRetISSQN>2']]],
    ['E0241', { service: '170501' }, []],
    ['E0310', { service: '999999' }, []],
    ['E0322', { ibsCbs: true }, [[/<cNBS>\d+<\/cNBS>/, '']]],
    ['E0370', { service: '070201' }, []],
    ['E0390', { service: '120101' }, []],
    [
      'E0431',
      {},
      [
        [
          '</vServPrest>',
          '</vServPrest><vDescCondIncond><vDescIncond>150.00</vDescIncond></vDescCondIncond>',
        ],
      ],
    ],
    ['E0595', {}, [['</tpRetISSQN>', '</tpRetISSQN><pAliq>5.01</pAliq>']]],
    ['E0712', {}, [['<pTotTribSN>6.00</pTotTribSN>', '<indTotTrib>0</indTotTrib>']]],
    ['E0910', {}, [['<indDest>0', '<indDest>1']]],
  ]
  for (const [code, input, changes] of cases) {
    const found = rejections(input, changes)
    assert.deepEqual(
      found.map((item) => item.code),
      [code],
      JSON.stringify(found),
    )
    assert.ok(found[0]!.message && found[0]!.why)
  }
})

test('the tax reform group is mandatory from October 2026, and from March 2027 for Simples', () => {
  const outsideSimples: Change[] = [
    ['<opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN>', '<opSimpNac>1</opSimpNac>'],
    [
      '<pTotTribSN>6.00</pTotTribSN>',
      '<vTotTrib><vTotTribFed>1.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst><vTotTribMun>1.00</vTotTribMun></vTotTrib>',
    ],
  ]
  const on = (day: string) =>
    [new Date(`${day}T12:00:00-03:00`), new Date(`${day}T13:00:00-03:00`)] as const
  const [september, laterInSeptember] = on('2026-09-30')
  const [october, laterInOctober] = on('2026-10-01')
  const [february, laterInFebruary] = on('2027-02-28')
  const [march, laterInMarch] = on('2027-03-01')
  assert.deepEqual(codesOf({ at: september }, outsideSimples, laterInSeptember), [])
  assert.deepEqual(codesOf({ at: october }, outsideSimples, laterInOctober), ['E0855'])
  assert.deepEqual(codesOf({ at: october }, [], laterInOctober), [])
  // Ato Conjunto RFB/CGIBS 27/2026: Simples has until March 2027, for every service.
  assert.deepEqual(codesOf({ at: february, ibsCbs: false }, [], laterInFebruary), [])
  assert.deepEqual(codesOf({ at: march, ibsCbs: false }, [], laterInMarch), ['E0855'])
  // Sending it before is allowed, and what the notinha writes by itself works on both days.
  assert.deepEqual(codesOf({ at: february, ibsCbs: true }, [], laterInFebruary), [])
  assert.deepEqual(codesOf({ at: february }, [], laterInFebruary), [])
  assert.deepEqual(codesOf({ at: march }, [], laterInMarch), [])

  // Ato Conjunto RFB/CGIBS 7/2026: so do these whatever the regime, and not the ones next to them.
  for (const service of ['010301', '010501', '010901', '160101']) {
    const input = { service, ibsCbs: false }
    for (const changes of [[], outsideSimples]) {
      const before = codesOf({ ...input, at: february }, changes, laterInFebruary)
      const after = codesOf({ ...input, at: march }, changes, laterInMarch)
      assert.deepEqual([before, after], [[], ['E0855']], service)
    }
  }
  for (const service of ['010201', '010401', '010601', '160201']) {
    const input = { service, ibsCbs: false, at: february }
    assert.deepEqual(codesOf(input, outsideSimples, laterInFebruary), ['E0855'], service)
  }
})

test('the shape check names the field and says what it expects', () => {
  const problems = (changes: Change[]) => checkShape(parseXml(change({}, changes)), '1.02').problems
  assert.match(problems([['<serie>1</serie>', '']])[0]!, /serie/)
  assert.match(problems([['<vServ>150.00', '<vServ>150,00']])[0]!, /vServ/)
  assert.match(
    problems([['<tpEmit>1</tpEmit>', '<tpEmit>1</tpEmit><inventado>1</inventado>']])[0]!,
    /inventado/,
  )
  assert.match(problems([['<cTribNac>010701', '<cTribNac>1.07']])[0]!, /cTribNac/)
})

test('calculates ISS and what is withheld', () => {
  const info = (changes: Change[]) => find(parseXml(change({ amount: 1000 }, changes)), 'infDPS')!
  const simples = totals(info([]), 5)
  assert.deepEqual([simples.service, simples.net], [100_000, 100_000])
  const outside = totals(
    info([
      ['<opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN>', '<opSimpNac>1</opSimpNac>'],
      ['<tpRetISSQN>1</tpRetISSQN>', '<tpRetISSQN>2</tpRetISSQN><pAliq>3.00</pAliq>'],
    ]),
    5,
  )
  assert.deepEqual([outside.rate, outside.iss, outside.net], [3, 3000, 97_000])
})

test('half a cent of tax always rounds up', () => {
  for (const [amount, rate, iss] of [
    [25, 2.26, 57],
    [50, 4.35, 218],
    [150, 2.01, 302],
    [1.5, 5, 8],
    [1000, 3, 3000],
  ] as const) {
    const outsideSimples: Change[] = [
      ['<opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN>', '<opSimpNac>1</opSimpNac>'],
    ]
    const info = find(parseXml(change({ amount }, outsideSimples)), 'infDPS')!
    assert.equal(totals(info, rate).iss, iss, `${rate}% of ${amount}`)
  }
})

test('the issuer can be the customer', () => {
  const xml = change({ customer: { document: '12ABC34501DE35', name: 'X' } }, [
    ['<tpEmit>1', '<tpEmit>2'],
  ])
  assert.equal(issuerOf(find(parseXml(xml), 'infDPS')!).document, '12ABC34501DE35')
})

test('warns about the ISS rate of a company in the Simples', () => {
  const plain = '<tpRetISSQN>1</tpRetISSQN>'
  const withheld = '<tpRetISSQN>2</tpRetISSQN>'
  const warning = (...changes: Change[]) =>
    simplesRate(find(parseXml(change({}, changes)), 'infDPS')!)
  assert.equal(warning(), undefined)
  assert.match(warning([plain, `${plain}<pAliq>3.00</pAliq>`])!, /E0625/)
  assert.match(warning([plain, withheld])!, /E0621/)
  assert.match(warning([plain, `${withheld}<pAliq>1.00</pAliq>`])!, /1\.80\. Veio 1\.00/)
  assert.equal(warning([plain, `${withheld}<pAliq>1.80</pAliq>`]), undefined)
  assert.equal(warning([plain, withheld], ['<regApTribSN>1', '<regApTribSN>2']), undefined)
})
