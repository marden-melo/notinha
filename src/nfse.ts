import { isoInBrazil } from './ids.ts'
import { NFSE_NS, type Layout } from './layout.ts'
import { reais, type Totals } from './rules.ts'
import { NOT_TAXED, TAXED_AT_CUSTOMER, TAXED_WHERE_PROVIDED } from './services.ts'
import { signXml, type Signer } from './signature.ts'
import { find, group, read, tag, type XmlElement } from './xml.ts'

export const NO_VALUE =
  'SEM VALOR FISCAL. Nota de teste criada pela notinha no computador de quem testa.'

const STATES: Record<string, string> = Object.fromEntries(
  '11RO 12AC 13AM 14RR 15PA 16AP 17TO 21MA 22PI 23CE 24RN 25PB 26PE 27AL 28SE 29BA 31MG 32ES 33RJ 35SP 41PR 42SC 43RS 50MS 51MT 52GO 53DF'
    .split(' ')
    .map((pair) => [pair.slice(0, 2), pair.slice(2)]),
)
const CAPITALS: Record<string, string> = {
  1100205: 'Porto Velho',
  1200401: 'Rio Branco',
  1302603: 'Manaus',
  1400100: 'Boa Vista',
  1501402: 'Belém',
  1600303: 'Macapá',
  1721000: 'Palmas',
  2111300: 'São Luís',
  2211001: 'Teresina',
  2304400: 'Fortaleza',
  2408102: 'Natal',
  2507507: 'João Pessoa',
  2611606: 'Recife',
  2704302: 'Maceió',
  2800308: 'Aracaju',
  2927408: 'Salvador',
  3106200: 'Belo Horizonte',
  3205309: 'Vitória',
  3304557: 'Rio de Janeiro',
  3550308: 'São Paulo',
  4106902: 'Curitiba',
  4205407: 'Florianópolis',
  4314902: 'Porto Alegre',
  5002704: 'Campo Grande',
  5103403: 'Cuiabá',
  5208707: 'Goiânia',
  5300108: 'Brasília',
}

/** Only the capitals have a name here. The others show their code. */
export const cityName = (code: string) => CAPITALS[code] ?? `Município ${code}`
export const stateOf = (code: string) => STATES[code.slice(0, 2)] ?? 'SP'
export const dotted = (service: string) => service.replace(/(..)(..)(..)/, '$1.$2.$3')

/** The city that collects the tax, by the general rule and its exceptions (LC 116/2003). */
function taxCity(info: XmlElement): string {
  const service = read(info, 'serv/cServ/cTribNac')
  const kind = read(info, 'valores/trib/tribMun/tribISSQN')
  if (NOT_TAXED.has(service) || (kind && kind !== '1')) return ''
  const issuer = read(info, 'cLocEmi')
  if (read(info, 'tpEmit') !== '1') return issuer
  const place = read(info, 'serv/locPrest/cLocPrestacao')
  // 0000000 stands for national waters, where the city of the provider applies.
  if (TAXED_WHERE_PROVIDED.has(service)) return /^0*$/.test(place) ? issuer : place
  if (TAXED_AT_CUSTOMER.has(service)) return read(info, 'toma/end/endNac/cMun')
  return issuer
}

export interface InvoiceInput {
  /** The DPS exactly as it came, so that its signature stays valid. */
  dps: string
  info: XmlElement
  layout: Layout
  key: string
  number: number
  documentNumber: number
  at: Date
  totals: Totals
  application: string
  signer: Signer
}

export function buildInvoice(input: InvoiceInput): string {
  const { dps, info, layout, key, number, documentNumber, at, totals, application, signer } = input
  const city = read(info, 'cLocEmi')
  const provided = read(info, 'serv/locPrest/cLocPrestacao')
  const taxed = taxCity(info)
  const issuer = find(info, { '2': 'toma', '3': 'interm' }[read(info, 'tpEmit')] ?? 'prest')
  const service = read(info, 'serv/cServ/cTribNac')
  const nbs = read(info, 'serv/cServ/cNBS')
  const municipal = read(info, 'serv/cServ/cTribMun')
  const shows = taxed !== '' && totals.rate !== undefined
  const values = group(
    'valores',
    totals.adjustment
      ? tag(layout === '1.02' ? 'vCalcAjusteBCISSQN' : 'vCalcDR', reais(totals.adjustment))
      : '',
    totals.benefit ? tag('vCalcBM', reais(totals.benefit)) : '',
    shows ? tag('vBC', reais(totals.base)) : '',
    shows ? tag('pAliqAplic', totals.rate!.toFixed(2)) : '',
    shows ? tag('vISSQN', reais(totals.iss)) : '',
    totals.withheld ? tag('vTotalRet', reais(totals.withheld)) : '',
    tag('vLiq', reais(totals.net)),
  )
  const body =
    tag('xLocEmi', cityName(city)) +
    tag('xLocPrestacao', provided ? cityName(provided) : 'Exterior') +
    tag('nNFSe', number) +
    (taxed && tag('cLocIncid', taxed) + tag('xLocIncid', cityName(taxed))) +
    tag('xTribNac', `Serviço ${dotted(service)} da lista nacional`) +
    (municipal && tag('xTribMun', `Código municipal ${municipal}`)) +
    (nbs && tag('xNBS', `Item ${nbs} da NBS`)) +
    tag('verAplic', application) +
    tag('ambGer', 2) +
    tag('tpEmis', 1) +
    tag('procEmi', 1) +
    tag('cStat', 100) +
    tag('dhProc', isoInBrazil(at)) +
    tag('nDFSe', documentNumber) +
    group(
      'emit',
      tag('CNPJ', read(issuer, 'CNPJ')),
      tag('CPF', read(issuer, 'CPF')),
      tag('IM', read(issuer, 'IM')),
      tag('xNome', read(issuer, 'xNome') || 'EMPRESA DE TESTE SEM VALIDADE'),
      group(
        'enderNac',
        tag('xLgr', 'Rua de Teste'),
        tag('nro', 'S/N'),
        tag('xBairro', 'Centro'),
        tag('cMun', city),
        tag('UF', stateOf(city)),
        tag('CEP', '00000000'),
      ),
    ) +
    values +
    tag('xOutInf', NO_VALUE) +
    dps
  return HEADER + signXml(root('NFSe', layout, `<infNFSe Id="NFS${key}">${body}</infNFSe>`), signer)
}

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>'
const root = (name: string, layout: Layout, body: string) =>
  `<${name} versao="${layout}" xmlns="${NFSE_NS}">${body}</${name}>`

export const EVENTS = {
  '101101': 'Cancelamento de NFS-e',
  '105102': 'Cancelamento de NFS-e por Substituição',
  '101103': 'Solicitação de Análise Fiscal para Cancelamento de NFS-e',
} as const
export type EventCode = keyof typeof EVENTS

export interface EventInput {
  /** The event request exactly as it came. */
  request: string
  layout: Layout
  key: string
  code: EventCode
  sequence: number
  documentNumber: number
  at: Date
  application: string
  signer: Signer
}

export function buildEvent(input: EventInput): string {
  const { request, layout, key, code, sequence, documentNumber, at, application, signer } = input
  const number = String(sequence).padStart(3, '0')
  const body =
    tag('verAplic', application) +
    tag('ambGer', 2) +
    tag('nSeqEvento', sequence) +
    tag('dhProc', isoInBrazil(at)) +
    tag('nDFSe', documentNumber) +
    request
  const info = `<infEvento Id="EVT${key}${code}${number}">${body}</infEvento>`
  return HEADER + signXml(root('evento', layout, info), signer)
}

export interface SubstitutionInput {
  layout: Layout
  oldKey: string
  newKey: string
  document: string
  reason: string
  text: string
  at: Date
  application: string
}

/** The request the system itself registers on the old invoice when a DPS replaces it. */
export function substitutionRequest(input: SubstitutionInput): string {
  const { layout, oldKey, newKey, document, reason, text, at, application } = input
  const body =
    tag('tpAmb', 2) +
    tag('verAplic', application) +
    tag('dhEvento', isoInBrazil(at)) +
    tag(document.length === 11 ? 'CPFAutor' : 'CNPJAutor', document) +
    tag('chNFSe', oldKey) +
    group(
      'e105102',
      tag('xDesc', EVENTS['105102']),
      tag('cMotivo', reason),
      tag('xMotivo', text),
      tag('chSubstituta', newKey),
    )
  return root('pedRegEvento', layout, `<infPedReg Id="PRE${oldKey}105102">${body}</infPedReg>`)
}
