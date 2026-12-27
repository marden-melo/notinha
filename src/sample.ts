import { createTestKit, TEST_CNPJ, type TestCertificate } from './certificate.ts'
import { dpsId, isoInBrazil } from './ids.ts'
import { NFSE_NS, type Layout } from './layout.ts'
import { signXml } from './signature.ts'
import { APPLICATION, pack, type Invoice, type Simulator } from './simulator.ts'
import { group, tag } from './xml.ts'

export interface DpsInput {
  /** `1.02` by default. */
  layout?: Layout
  /** CNPJ of the provider. The default is made up. */
  cnpj?: string
  city?: string
  series?: string | number
  number?: string | number
  /** Amount of the service, in reais. */
  amount?: number
  service?: string
  description?: string
  customer?: { document: string; name: string }
  /** Access key of an invoice that this one replaces. */
  replaces?: string
  at?: Date
  /**
   * Adds the tax reform group. By default, only from March 2027 on, when Simples must send it.
   * It only works with layout 1.02.
   */
  ibsCbs?: boolean
  /** PEM key and certificate to sign with. By default, a throwaway pair. */
  signer?: TestCertificate
}

/** The ordinary case of IBS and CBS: taxed in full. */
const FULL_TAX = tag('CST', '000') + tag('cClassTrib', '000001')

let company: TestCertificate | undefined
const ownSigner = () => (company ??= createTestKit().company)

/** Writes and signs a small and valid DPS, of a company in the Simples Nacional. */
export function createDps(input: DpsInput = {}): string {
  const {
    layout = '1.02',
    cnpj = TEST_CNPJ,
    city = '3550308',
    series = 1,
    number = 1,
    amount = 150,
    service = '010701',
    description = 'Suporte técnico em informática',
    customer = { document: '52998224725', name: 'Cliente de Teste' },
    replaces,
    at = new Date(Date.now() - 1000),
    signer = ownSigner(),
  } = input
  const latest = layout === '1.02'
  const date = isoInBrazil(at)
  const ibsCbs = latest && (input.ibsCbs ?? date >= '2027-03')
  // Its presence is mandatory together with IBS and CBS. The code itself is not checked here.
  const nbs = ibsCbs ? tag('cNBS', '115013000') : ''
  const body = [
    tag('tpAmb', 2),
    tag('dhEmi', date),
    tag('verAplic', APPLICATION),
    tag('serie', series),
    tag('nDPS', number),
    tag('dCompet', date.slice(0, 10)),
    tag('tpEmit', 1),
    latest ? tag('finNFSe', 0) : '',
    tag('cLocEmi', city),
    group(
      'subst',
      tag('chSubstda', replaces),
      replaces ? tag('cMotivo', '99') + tag('xMotivo', 'Correção dos dados da nota') : '',
    ),
    group(
      'prest',
      tag('CNPJ', cnpj),
      group('regTrib', tag('opSimpNac', 3), tag('regApTribSN', 1), tag('regEspTrib', 0)),
    ),
    group(
      'toma',
      tag(customer.document.length === 11 ? 'CPF' : 'CNPJ', customer.document),
      tag('xNome', customer.name),
    ),
    latest ? tag('indDest', 0) : '',
    group(
      'serv',
      group('locPrest', tag('cLocPrestacao', city)),
      group('cServ', tag('cTribNac', service), nbs, tag('xDescServ', description)),
    ),
    group(
      'valores',
      group('vServPrest', tag('vServ', amount.toFixed(2))),
      group(
        'trib',
        group('tribMun', tag('tribISSQN', 1), tag('tpRetISSQN', 1)),
        group('totTrib', tag('pTotTribSN', '6.00')),
      ),
    ),
    ibsCbs ? group('IBSCBS', group('valores', group('trib', FULL_TAX))) : '',
  ].join('')
  const id = dpsId({ city, document: cnpj }, String(series), String(number))
  return signXml(
    `<?xml version="1.0" encoding="UTF-8"?><DPS versao="${layout}" xmlns="${NFSE_NS}"><infDPS Id="${id}">${body}</infDPS></DPS>`,
    signer,
  )
}

export interface CancellationInput {
  key: string
  layout?: Layout
  cnpj?: string
  reason?: string
  signer?: TestCertificate
}

/** Writes and signs a request to cancel an invoice. */
export function createCancellation(input: CancellationInput): string {
  const {
    key,
    layout = '1.02',
    cnpj = key.slice(9, 23),
    reason = 'Nota emitida para teste',
    signer = ownSigner(),
  } = input
  const body =
    tag('tpAmb', 2) +
    tag('verAplic', APPLICATION) +
    tag('dhEvento', isoInBrazil(new Date())) +
    tag('CNPJAutor', cnpj) +
    tag('chNFSe', key) +
    group(
      'e101101',
      tag('xDesc', 'Cancelamento de NFS-e'),
      tag('cMotivo', 9),
      tag('xMotivo', reason),
    )
  return signXml(
    `<?xml version="1.0" encoding="UTF-8"?><pedRegEvento versao="${layout}" xmlns="${NFSE_NS}"><infPedReg Id="PRE${key}101101">${body}</infPedReg></pedRegEvento>`,
    signer,
  )
}

const SERVICES = [
  ['010701', 'Suporte técnico em informática', 180],
  ['060101', 'Corte de cabelo e barba', 75],
  ['140101', 'Troca de óleo e revisão', 320.5],
  ['080201', 'Curso de violão, quatro aulas', 260],
  ['170601', 'Campanha de divulgação da loja', 1250],
] as const
const CUSTOMERS = [
  ['52998224725', 'Joana Ribeiro'],
  ['11222333000181', 'Padaria Pão Quente Ltda'],
  ['12ABC34501DE35', 'Oficina Boa Vista Ltda'],
  ['11144477735', 'Caio Menezes'],
] as const

/** A made-up sale for the button of the panel. The series is out of the way of your system's. */
export function sampleDps(simulator: Simulator): string {
  const number = simulator.sales.size + 1
  const [service, description, amount] = SERVICES[number % SERVICES.length]!
  const [document, name] = CUSTOMERS[number % CUSTOMERS.length]!
  const taken = [...simulator.invoices.values()].filter(({ series }) => series === '900').length
  return pack(
    createDps({
      series: 900,
      number: Math.max(number, taken + 1),
      service,
      description,
      amount,
      customer: { document, name },
    }),
  )
}

export const sampleCancellation = ({ key, layout }: Invoice) =>
  pack(createCancellation({ key, layout }))
