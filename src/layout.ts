/**
 * The shape of a DPS and of an event request, written by hand from the public layout spreadsheets
 * (Anexos I and II). It explains each problem in words, which an XSD validator does not.
 *
 * In each group, `?` marks what is optional, `*n` what may repeat and `(a|b)` a choice.
 * A name after `:` gives the type when it is not the name of the field itself.
 */
import { attribute, elements, textOf, type XmlElement } from './xml.ts'

export const NFSE_NS = 'http://www.sped.fazenda.gov.br/nfse'
export const LAYOUTS = ['1.01', '1.02'] as const
export type Layout = (typeof LAYOUTS)[number]

const person = 'CAEPF? IM? xNome:name? end? fone? email?'
const id = '(CNPJ|CPF|NIF|cNaoNIF)'
const address = 'xLgr:text255 nro:text60 xCpl:text156? xBairro:text60'

const LATEST: Record<string, string> = {
  DPS: 'infDPS',
  infDPS:
    'tpAmb dhEmi:dateTime verAplic:text20 serie nDPS dCompet:date tpEmit cMotivoEmisTI? finNFSe:zero chNFSeRej:key? cLocEmi:city subst? prest toma:person? indDest:flag dest? interm:person? serv valores IBSCBS?',
  subst: 'chSubstda:key cMotivo:substitution xMotivo:reason?',
  prest: `${id} ${person} regTrib`,
  person: `${id} ${person}`,
  dest: `${id} xNome:line150 end? fone? email?`,
  regTrib: 'opSimpNac:from1to3 regApTribSN:from1to3? regEspTrib',
  end: `(endNac|endExt) ${address}`,
  endNac: 'cMun:city CEP',
  endExt: 'cPais:country cEndPost xCidade:free60 xEstProvReg:free60',
  simpleAddress: `(CEP|endExt:endExtSimple) ${address}`,
  endExtSimple: 'cEndPost xCidade:free60 xEstProvReg:free60',
  serv: 'locPrest cServ comExt? obra? atvEvento? infoCompl?',
  locPrest: '(cLocPrestacao:city|cPaisPrestacao:country)',
  cServ: 'cTribNac cTribMun? cNBS? cIntContrib? xDescServ:description',
  comExt:
    'mdPrestacao vincPrest tpMoeda nFatura:digits20? vFatura:money? mecAFComexP mecAFComexT movTempBens nDUIMP? nDUE? mdic:flag nContCambio:digits20?',
  obra: 'inscImobFisc:free30? (cObra:free30|cCIB|end:simpleAddress)',
  atvEvento: 'xNome:line255 dtIni:date dtFim:date cMun:city? (idAtvEvt:free30|end:simpleAddress)',
  infoCompl: 'idDocTec:free40? docRef:line255? xPed:text60? gItemPed? xInfComp:line2000?',
  gItemPed: 'xItemPed:text60*99',
  valores: 'vServPrest vDescCondIncond? vAjusteBC:unchecked? trib?',
  vServPrest: 'vReceb:money? vServ:money',
  vDescCondIncond: 'vDescIncond:money? vDescCond:money?',
  trib: 'tribMun tribFed? totTrib',
  tribMun: 'tribISSQN cPaisResult:country? tpImunidade? exigSusp? BM? tpRetISSQN:from1to3 pAliq?',
  exigSusp: 'tpSusp nProcesso',
  BM: 'nBM (vRedBCBM:money|pRedBCBM:percent)?',
  tribFed: 'piscofins? vRetCP:money? vRetIRRF:money? vRetCSLL:money?',
  piscofins:
    'CST:federalCST vBCPisCofins:money? pAliqPis:rate? pAliqCofins:rate? vPis:money? vCofins:money? tpRetPisCofins?',
  totTrib: '(vTotTrib|pTotTrib|indTotTrib:zero|pTotTribSN:rate)',
  vTotTrib: 'vTotTribFed:money vTotTribEst:money vTotTribMun:money',
  pTotTrib: 'pTotTribFed:percent pTotTribEst:percent pTotTribMun:percent',
  IBSCBS:
    'indFinal:flag? cIndOp:digits6? tpOper? gRefNFSe? tpEnteGov? imovel:unchecked? bensMoveis:unchecked?*1000 condominios:unchecked? valores:ibsValores',
  gRefNFSe: 'refNFSe:key*99',
  ibsValores: 'trib:ibsTrib',
  ibsTrib: 'CST:digits3 cClassTrib:digits6 gIBSCBS?',
  gIBSCBS: 'cCredPres? gTribRegular? gDif?',
  gTribRegular: 'CSTReg:digits3 cClassTribReg:digits6',
  gDif: 'pDifUF:percent pDifMun:percent pDifCBS:percent',

  pedRegEvento: 'infPedReg',
  infPedReg:
    'tpAmb verAplic:text20 dhEvento:dateTime (CNPJAutor:CNPJ|CPFAutor:CPF) chNFSe:key (e101101|e105102|e101103)',
  e101101: 'xDesc:cancelText cMotivo:cancelReason xMotivo:reason',
  e105102: 'xDesc:substitutionText cMotivo:substitution xMotivo:reason? chSubstituta:key',
  e101103: 'xDesc:analysisText cMotivo:cancelReason xMotivo:reason',
}

/** Where layout 1.01 differs. */
const OLDER: Record<string, string> = {
  infDPS:
    'tpAmb dhEmi:dateTime verAplic:text20 serie nDPS dCompet:date tpEmit cMotivoEmisTI? chNFSeRej:key? cLocEmi:city subst? prest toma:person? interm:person? serv valores IBSCBS?',
  person: `${id} ${person.replace('xNome:name?', 'xNome:name')}`,
  cServ: 'cTribNac cTribMun? xDescServ:description cNBS? cIntContrib?',
  comExt:
    'mdPrestacao vincPrest tpMoeda vServMoeda:money mecAFComexP mecAFComexT movTempBens nDI:text12? nRE:text12? mdic:flag',
  atvEvento: 'xNome:line255 dtIni:date dtFim:date (idAtvEvt:free30|end:simpleAddress)',
  valores: 'vServPrest vDescCondIncond? vDedRed:unchecked? trib',
  IBSCBS:
    'finNFSe:zero indFinal:flag? cIndOp:digits6 tpOper? gRefNFSe? tpEnteGov? indDest:flag dest? imovel:unchecked? valores:ibsValores',
  ibsValores: 'gReeRepRes:unchecked? trib:ibsTrib',
  ibsTrib: 'gIBSCBS',
  gIBSCBS: 'CST:digits3 cClassTrib:digits6 cCredPres? gTribRegular? gDif?',
}

type Simple = [accepts: RegExp | ((value: string) => boolean), expected: string]

const digits = (length: number): Simple => [
  new RegExp(`^\\d{${length}}$`),
  `${length} algarismos, sem ponto nem traço`,
]
const oneOf = (...values: string[]): Simple => [
  (value) => values.includes(value),
  values.length === 1 ? `"${values[0]}"` : `um destes: ${values.join(', ')}`,
]
const range = (from: number, to: number, ...others: string[]): Simple =>
  oneOf(...Array.from({ length: to - from + 1 }, (_, index) => String(from + index)), ...others)
const twoDigits = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => String(from + index).padStart(2, '0'))
/** Characters count one by one, as in the XSD, and not by UTF-16 unit. */
const fits = (value: string, max: number, min = 1) => {
  const { length } = [...value]
  return length >= min && length <= max
}
const free = (max: number): Simple => [(value) => fits(value, max), `de 1 a ${max} caracteres`]
const line = (max: number, min = 1): Simple => [
  (value) => fits(value, max, min) && /^[!-ÿ](?:[ -ÿ]*[!-ÿ])?$/.test(value),
  `de ${min} a ${max} caracteres, em uma linha só, sem espaço no começo ou no fim e sem símbolos especiais, como travessão, aspas curvas e emoji`,
]
const amount = (pattern: string, example: string): Simple => [
  new RegExp(`^(?:${pattern})$`),
  `número com ponto e duas casas, como ${example}`,
]

const SIMPLE: Record<string, Simple> = {
  tpAmb: oneOf('1', '2'),
  dateTime: [
    (value) =>
      /^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d([-+](0\d|1[01]):00|\+12:00)$/.test(
        value,
      ) && isDate(value.slice(0, 10)),
    'data e hora com fuso e sem milésimos, como 2026-12-01T10:30:00-03:00 ("Z" não é aceito)',
  ],
  date: [isDate, 'data no formato AAAA-MM-DD'],
  serie: [/^(\d{1,4}|[0-8]\d{4})$/, 'até 5 algarismos'],
  nDPS: [/^[1-9]\d{0,14}$/, 'até 15 algarismos, sem zero na frente'],
  tpEmit: range(1, 3),
  cMotivoEmisTI: range(1, 4),
  zero: oneOf('0'),
  flag: oneOf('0', '1'),
  from1to3: range(1, 3),
  key: [/^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/, 'chave de acesso com 50 posições'],
  city: [/^\d{7}$/, 'código do município no IBGE, com 7 algarismos'],
  country: [/^[A-Z]{2}$/, 'sigla do país com 2 letras maiúsculas, como US'],
  substitution: oneOf('01', '02', '03', '04', '05', '99'),
  cancelReason: oneOf('1', '2', '9'),
  reason: line(255, 15),
  CNPJ: [/^[0-9A-Z]{14}$/, '14 posições, só algarismos e letras maiúsculas'],
  CPF: digits(11),
  CAEPF: digits(14),
  NIF: free(40),
  cNaoNIF: range(0, 2),
  IM: free(15),
  name: free(300),
  fone: [/^\d{6,20}$/, 'de 6 a 20 algarismos'],
  email: line(80),
  CEP: digits(8),
  cEndPost: free(11),
  regEspTrib: range(0, 6, '9'),
  cTribNac: digits(6),
  cTribMun: digits(3),
  cNBS: digits(9),
  cIntContrib: [/^[a-zA-Z0-9]{1,20}$/, 'até 20 letras sem acento ou algarismos'],
  description: [
    (value) => fits(value, 2000) && value.trim() !== '',
    'texto de 1 a 2000 caracteres',
  ],
  mdPrestacao: range(0, 5),
  vincPrest: range(0, 6, '9'),
  tpMoeda: digits(3),
  mecAFComexP: oneOf(...twoDigits(0, 8)),
  mecAFComexT: oneOf(...twoDigits(0, 26)),
  movTempBens: range(0, 3),
  nDUIMP: line(15, 15),
  nDUE: line(14, 14),
  cCIB: [(value) => fits(value, 8, 8), '8 caracteres'],
  tribISSQN: range(1, 4),
  tpImunidade: range(0, 5),
  tpSusp: range(1, 2),
  nProcesso: digits(30),
  nBM: digits(14),
  pAliq: amount('0|\\d(\\.\\d\\d)?', '5.00'),
  federalCST: digits(2),
  tpRetPisCofins: range(0, 9),
  tpOper: range(1, 5),
  tpEnteGov: range(1, 4),
  cCredPres: digits(2),
  digits3: digits(3),
  digits6: digits(6),
  digits20: [/^\d{1,20}$/, 'até 20 algarismos'],
  money: amount('0|0\\.\\d\\d|[1-9]\\d{0,14}(\\.\\d\\d)?', '1500.00'),
  rate: amount('0|0\\.\\d\\d|[1-9]\\d?(\\.\\d\\d)?', '6.00'),
  percent: amount('0|0\\.\\d\\d|[1-9]\\d{0,2}(\\.\\d\\d)?', '15.50'),
  free30: free(30),
  free40: free(40),
  free60: free(60),
  text12: line(12),
  text20: line(20),
  text60: line(60),
  text156: line(156),
  text255: line(255),
  line150: line(150),
  line255: line(255),
  line2000: line(2000),
  cancelText: oneOf('Cancelamento de NFS-e'),
  substitutionText: oneOf('Cancelamento de NFS-e por Substituição'),
  analysisText: oneOf('Solicitação de Análise Fiscal para Cancelamento de NFS-e'),
}

function isDate(text: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}

interface Slot {
  options: { name: string; type: string }[]
  optional: boolean
  max: number
}

const parsed = new Map<string, Slot[]>()

function slotsOf(type: string, layout: Layout): Slot[] | undefined {
  const text = (layout === '1.01' ? OLDER[type] : undefined) ?? LATEST[type]
  if (text === undefined) return undefined
  let slots = parsed.get(text)
  if (!slots) {
    slots = text.split(' ').map((item) => {
      const [, names = '', optional, max] = /^\(?([^()?*]+)\)?(\?)?(?:\*(\d+))?$/.exec(item) ?? []
      return {
        options: names.split('|').map((option) => {
          const [name = '', kind = name] = option.split(':')
          return { name, type: kind }
        }),
        optional: Boolean(optional),
        max: Number(max ?? 1),
      }
    })
    parsed.set(text, slots)
  }
  return slots
}

export interface Shape {
  problems: string[]
  /** Groups that were let through without a check. */
  unchecked: string[]
}

/** Compares a document with its layout and lists every difference found. */
export function checkShape(root: XmlElement, layout: Layout): Shape {
  const shape: Shape = { problems: [], unchecked: [] }
  const { problems, unchecked } = shape
  const show = (slot: Slot) => slot.options.map(({ name }) => `<${name}>`).join(' ou ')

  const visit = (node: XmlElement, type: string, path: string): void => {
    if (type === 'unchecked') return void unchecked.push(path)
    const slots = slotsOf(type, layout)
    if (!slots) {
      const [accepts, expected] = SIMPLE[type]!
      if (elements(node).length) return void problems.push(`${path}: não tem campos dentro.`)
      const value = textOf(node)
      const valid = typeof accepts === 'function' ? accepts(value) : accepts.test(value)
      if (valid) return
      const shown = value.length > 40 ? `${value.slice(0, 40)}…` : value
      problems.push(
        value === ''
          ? `${path} está vazio. Preencha ou tire o campo.`
          : `${path}: "${shown}" não serve. Esperado: ${expected}.`,
      )
      return
    }
    if (textOf(node).trim()) problems.push(`${path}: há texto solto entre os campos.`)
    let position = 0
    const counts = slots.map(() => 0)
    const chosen: string[] = []
    for (const child of elements(node)) {
      const here = `${path}/${child.local}`
      const index = slots.findIndex(({ options }) =>
        options.some(({ name }) => name === child.local),
      )
      const slot = slots[index]
      if (!slot || child.ns !== NFSE_NS) {
        problems.push(`<${child.local}> não existe em ${path} no leiaute ${layout}.`)
        continue
      }
      if (index < position) {
        problems.push(
          `<${child.local}> está fora de ordem em ${path}: vem antes de ${show(slots[position]!)}.`,
        )
      } else position = index
      counts[index]!++
      if (chosen[index] && chosen[index] !== child.local) {
        problems.push(`${path}: use só um destes: ${show(slot)}.`)
      } else if (counts[index]! === slot.max + 1) {
        problems.push(`${here} aparece vezes demais. O limite é ${slot.max}.`)
      }
      chosen[index] = child.local
      visit(child, slot.options.find(({ name }) => name === child.local)!.type, here)
    }
    slots.forEach((slot, index) => {
      if (!slot.optional && !counts[index]) problems.push(`Falta ${show(slot)} em ${path}.`)
    })
  }

  const [info, ...rest] = elements(root).filter(({ local }) => local !== 'Signature')
  const [expected] = slotsOf(root.local, layout) ?? []
  const name = expected?.options[0]?.name ?? ''
  if (!info || info.local !== name || rest.length) {
    problems.push(`<${root.local}> precisa ter um único <${name}>.`)
  } else {
    if (!attribute(info, 'Id')) problems.push(`Falta o atributo Id em <${name}>.`)
    visit(info, name, name)
  }
  return shape
}
