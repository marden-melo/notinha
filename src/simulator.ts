import { EventEmitter } from 'node:events'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createTestKit, type TestCertificate } from './certificate.ts'
import { accessKey } from './ids.ts'
import { checkShape, LAYOUTS, NFSE_NS, type Layout } from './layout.ts'
import { buildEvent, buildInvoice, EVENTS, substitutionRequest, type EventCode } from './nfse.ts'
import {
  checkDps,
  issuerOf,
  MESSAGES,
  reject,
  simplesRate,
  totals,
  type Code,
  type Rejection,
  type Totals,
} from './rules.ts'
import { checkSignature, type SignatureProblem } from './signature.ts'
import {
  attribute,
  elements,
  find,
  parseXml,
  read,
  walk,
  XmlError,
  type XmlElement,
} from './xml.ts'
import { VERSION } from './version.ts'

export const APPLICATION = `notinha_${VERSION}`

/** What can go wrong on purpose. The same names work in the panel, in the terminal and in code. */
export const FAILURES = [
  'sem-resposta',
  'lenta',
  'erro-500',
  'fora-do-ar',
  'limite',
  'duplicada',
  'cancelamento-recusado',
] as const
export type FailureName = (typeof FAILURES)[number]

export interface Failure {
  name: FailureName
  /** How many requests still fail. Infinity means until you change it. */
  times: number
  /** Waiting time of `lenta`, and what `limite` asks the client to wait. */
  seconds: number
}

export interface Options {
  failure?: FailureName
  /** How many requests fail before everything goes back to normal. Default: 1. */
  times?: number
  /** For `lenta` and `limite`. Default: 30. */
  seconds?: number
  /** City tax rate, in percent, for a DPS that does not bring one. Default: 5. */
  taxRate?: number
}

export interface EventRecord {
  code: EventCode
  name: string
  sequence: number
  layout: Layout
  at: string
  reason: string
  xml: string
  documentNumber: number
}

export interface Party {
  document: string
  name: string
  city: string
}

export interface Invoice {
  key: string
  number: number
  documentNumber: number
  layout: Layout
  dpsId: string
  series: string
  dpsNumber: string
  issuedAt: string
  competence: string
  city: string
  provider: Party
  customer: Party
  service: string
  description: string
  totals: Totals
  status: 'valid' | 'cancelled'
  replaces?: string
  replacedBy?: string
  events: EventRecord[]
  /** Whether the client has been told that this invoice exists. */
  known: boolean
  /** Set when a cancellation was asked for. `lost`: it happened and the client was not told. */
  cancellation?: 'done' | 'lost' | 'refused'
  xml: string
  sale: number
}

/** One sale, with every attempt to issue an invoice for it. */
export interface Sale {
  id: number
  customer: string
  amount: number
  description: string
  attempts: number
  keys: string[]
}

/**
 * - `none`: no invoice came out.
 * - `ok`: one invoice, and the client knows its key.
 * - `lost`: one invoice that the client does not know about.
 * - `twice`: more than one valid invoice for the same sale.
 * - `cancelled`: every invoice of the sale was cancelled.
 */
export type Verdict = 'none' | 'ok' | 'lost' | 'twice' | 'cancelled'

export interface Exchange {
  id: number
  at: string
  method: string
  path: string
  /** 0 when the client got no answer. */
  status: number
  ms: number
  summary: string
  rejections: Rejection[]
  notices: string[]
  failure?: FailureName
  key?: string
  sale?: number
}

export class Refused extends Error {
  readonly rejections: Rejection[]
  /** The sale the refused document belongs to. */
  sale?: number
  constructor(...rejections: Rejection[]) {
    super(rejections.map(({ code, why }) => (code ? `${code}: ${why}` : why)).join('\n'))
    this.rejections = rejections
  }
}

const MAX_XML = 5_000_000
const MAX_KEPT = 2000

/** Reads the gzip + base64 envelope that every document travels in. */
export function unpack(text: unknown, field: string): string {
  const wrong = (why: string) => new Refused(reject('E1225', why))
  if (typeof text !== 'string' || !text) {
    throw wrong(`O corpo precisa ser um JSON com o campo ${field}: o XML em gzip e depois base64.`)
  }
  if (!/^[A-Za-z0-9+/\s]+={0,2}\s*$/.test(text)) throw wrong(`${field} não está em base64.`)
  const data = Buffer.from(text, 'base64')
  let bytes: Buffer
  try {
    bytes = gunzipSync(data, { maxOutputLength: MAX_XML })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw wrong('O XML passa de 5 MB depois de aberto.')
    }
    throw wrong(
      data.toString('latin1', 0, 200).trimStart().startsWith('<')
        ? `${field} tem o XML em base64, mas faltou comprimir com gzip antes.`
        : `${field} não é um gzip válido. Comprima o XML com gzip e depois passe para base64.`,
    )
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Refused(reject('E1229', 'Salve o XML em UTF-8 antes de assinar.'))
  }
}

export const pack = (xml: string) => gzipSync(xml).toString('base64')

const SIGNATURE_CODES: Record<SignatureProblem, Code> = {
  missing: 'E0717',
  invalid: 'E0714',
  certificate: 'E0715',
}

export class Simulator extends EventEmitter<{ change: [] }> {
  readonly invoices = new Map<string, Invoice>()
  readonly sales = new Map<number, Sale>()
  readonly exchanges: Exchange[] = []
  /** Everything the national database would hand out, in order (NSU). */
  readonly documents: { nsu: number; key: string; event?: EventRecord }[] = []
  readonly taxRate: number
  #failure: Failure | null = null
  #byDps = new Map<string, string>()
  #numbers = new Map<string, number>()
  #fingerprints = new Map<string, number>()
  #documentNumber = 0
  #exchangeId = 0
  #saleId = 0
  #signer: TestCertificate | undefined

  constructor({ failure, times, seconds, taxRate = 5 }: Options = {}) {
    super()
    this.setMaxListeners(0)
    this.taxRate = taxRate
    if (failure) this.fail(failure, { times, seconds })
  }

  /** The certificate that signs the invoices. It is made when needed and lives only in memory. */
  get signer(): TestCertificate {
    return (this.#signer ??= createTestKit().server)
  }

  get failure(): Failure | null {
    return this.#failure && { ...this.#failure }
  }

  /** Makes the next requests go wrong in the chosen way. */
  fail(name: FailureName, options: { times?: number; seconds?: number } = {}): void {
    const { times = 1, seconds = 30 } = options
    if (!FAILURES.includes(name)) throw new Error(`Não conheço a falha "${String(name)}".`)
    if (!(times >= 1)) throw new Error('times precisa ser 1 ou mais.')
    if (!(seconds >= 0 && seconds <= 3600)) throw new Error('seconds vai de 0 a 3600.')
    this.#failure = { name, times, seconds }
    this.emit('change')
  }

  /** Back to normal. */
  heal(): void {
    this.#failure = null
    this.emit('change')
  }

  /** Uses the failure up, if it is one of these. */
  takeFailure(...names: FailureName[]): Failure | null {
    const failure = this.#failure
    if (!failure || !names.includes(failure.name)) return null
    const taken = { ...failure }
    if (--failure.times < 1) this.#failure = null
    return taken
  }

  reset(): void {
    this.invoices.clear()
    this.sales.clear()
    this.exchanges.length = 0
    this.documents.length = 0
    this.#byDps.clear()
    this.#numbers.clear()
    this.#fingerprints.clear()
    this.#documentNumber = 0
    this.#failure = null
    this.emit('change')
  }

  record(exchange: Omit<Exchange, 'id'>): Exchange {
    const kept = { id: ++this.#exchangeId, ...exchange }
    this.exchanges.push(kept)
    if (this.exchanges.length > MAX_KEPT) this.exchanges.shift()
    this.emit('change')
    return kept
  }

  keyOf(dpsId: string): string | undefined {
    return this.#byDps.get(dpsId)
  }

  verdict(sale: Sale): Verdict {
    const invoices = sale.keys.map((key) => this.invoices.get(key)!)
    const valid = invoices.filter(({ status }) => status === 'valid')
    if (!invoices.length) return 'none'
    if (!valid.length) return 'cancelled'
    if (valid.length > 1) return 'twice'
    return valid[0]!.known ? 'ok' : 'lost'
  }

  /** The client was told, by an answer or by a query, that these invoices exist. */
  learn(...keys: string[]): void {
    for (const key of keys) {
      const invoice = this.invoices.get(key)
      if (invoice) invoice.known = true
    }
    this.emit('change')
  }

  /** The client was told that this invoice is cancelled. */
  learnCancellation(key: string): void {
    const invoice = this.invoices.get(key)
    if (invoice?.cancellation === 'lost') invoice.cancellation = 'done'
    this.emit('change')
  }

  /** Issues an invoice from the content of `dpsXmlGZipB64`, or throws `Refused`. */
  issue(packed: unknown): { invoice: Invoice; notices: string[] } {
    const source = unpack(packed, 'dpsXmlGZipB64')
    const { root, layout } = open(source, 'DPS')
    const info = find(root, 'infDPS')!
    const now = new Date()
    const sale = this.#attempt(info)
    let notices: string[]
    try {
      notices = checkBody(root, info, layout, () =>
        checkDps(info, {
          layout,
          now,
          defaultRate: this.taxRate,
          statusOf: (key) => this.invoices.get(key)?.status,
          keyOf: (id) => this.keyOf(id),
        }),
      )
    } catch (error) {
      if (error instanceof Refused) error.sale = sale.id
      throw error
    }
    const issuer = issuerOf(info)
    const amounts = totals(info, this.taxRate)
    if (amounts.assumedRate) {
      notices.push(
        `A DPS não traz a alíquota do ISS. A notinha usou ${this.taxRate}%; o serviço real usa a que o município cadastrou.`,
      )
    }
    const rateProblem = simplesRate(info)
    if (rateProblem) notices.push(rateProblem)
    const series = read(info, 'serie')
    if (Number(series) === 0) {
      notices.push('A série 0 cabe no leiaute, mas a regra oficial fala em 1 a 49999.')
    }
    const counter = `${issuer.city}/${issuer.document}`
    const number = (this.#numbers.get(counter) ?? 0) + 1
    const key = accessKey({ ...issuer, number, issuedAt: now, series, layout })
    const documentNumber = this.#documentNumber + 1
    const xml = buildInvoice({
      dps: source.slice(root.start, root.end),
      info,
      layout,
      key,
      number,
      documentNumber,
      at: now,
      totals: amounts,
      application: APPLICATION,
      signer: this.signer,
    })
    const party = (name: string): Party => {
      const node = find(info, name)
      const document = ['CNPJ', 'CPF', 'NIF'].map((field) => read(node, field)).find(Boolean) ?? ''
      return { document, name: read(node, 'xNome'), city: read(node, 'end/endNac/cMun') }
    }
    const invoice: Invoice = {
      key,
      number,
      documentNumber,
      layout,
      dpsId: attribute(info, 'Id')!,
      series,
      dpsNumber: read(info, 'nDPS'),
      issuedAt: now.toISOString(),
      competence: read(info, 'dCompet'),
      city: issuer.city,
      provider: party('prest'),
      customer: party('toma'),
      service: read(info, 'serv/cServ/cTribNac'),
      description: read(info, 'serv/cServ/xDescServ'),
      totals: amounts,
      status: 'valid',
      events: [],
      known: false,
      xml,
      sale: sale.id,
    }
    this.#numbers.set(counter, number)
    this.#documentNumber = documentNumber
    this.#byDps.set(invoice.dpsId, key)
    this.invoices.set(key, invoice)
    sale.keys.push(key)
    this.#publish(key)

    const old = this.invoices.get(read(info, 'subst/chSubstda'))
    if (old) {
      invoice.replaces = old.key
      old.replacedBy = key
      const reason = read(info, 'subst/cMotivo')
      const text = read(info, 'subst/xMotivo')
      const request = substitutionRequest({
        layout,
        oldKey: old.key,
        newKey: key,
        document: issuer.document,
        reason,
        text,
        at: now,
        application: APPLICATION,
      })
      this.#register(old, '105102', request, layout, text, now)
      // Asking for the replacement is asking for this cancellation.
      old.cancellation = 'done'
    }
    this.emit('change')
    return { invoice, notices }
  }

  /** Counts an attempt that the service was too broken to look at, and returns its sale. */
  miss(packed: unknown): number | undefined {
    try {
      const { root } = open(unpack(packed, 'dpsXmlGZipB64'), 'DPS')
      return this.#attempt(find(root, 'infDPS')!).id
    } catch (error) {
      if (error instanceof Refused) return undefined
      throw error
    }
  }

  /** Registers an event from `pedidoRegistroEventoXmlGZipB64`, or throws `Refused`. */
  registerEvent(
    key: string,
    packed: unknown,
    refuse: () => boolean = () => false,
  ): { invoice: Invoice; event: EventRecord; notices: string[] } {
    const source = unpack(packed, 'pedidoRegistroEventoXmlGZipB64')
    const { root, layout } = open(source, 'pedRegEvento')
    const info = find(root, 'infPedReg')!
    const asked = read(info, 'chNFSe')
    const code = elements(info)
      .map(({ local }) => local.slice(1))
      .find((name): name is EventCode => Object.hasOwn(EVENTS, name))
    const invoice = this.invoices.get(asked)
    const notices = checkBody(root, info, layout, () => {
      const found: Rejection[] = []
      const id = attribute(info, 'Id') ?? ''
      if (id !== `PRE${asked}${code}`) {
        found.push(reject('E1827', `O Id é "${id}", mas os campos formam "PRE${asked}${code}".`))
      }
      if (asked !== key) {
        found.push({
          message: 'A chave do endereço não é a mesma do XML.',
          why: `O endereço traz ${key} e chNFSe traz ${asked}. Não encontrei o código oficial deste caso.`,
        })
      }
      if (read(info, 'tpAmb') === '1') {
        found.push(reject('E1845', 'tpAmb está 1 (produção). Aqui use tpAmb 2.'))
      }
      if (!invoice) {
        const why = `A nota ${asked} não foi emitida nesta notinha. Ela esquece tudo ao desligar.`
        return [...found, reject('E1831', why)]
      }
      const author = read(info, 'CNPJAutor') || read(info, 'CPFAutor')
      const issuer = invoice.dpsId.slice(11, 25)
      if (author.padStart(14, '0') !== issuer) {
        found.push(
          reject(
            find(info, 'CPFAutor') ? 'E0816' : 'E0813',
            `Só quem emitiu a nota pode pedir este evento. O autor é ${author} e o emitente é ${issuer}.`,
          ),
        )
      }
      if (code === '105102') {
        found.push({
          message: 'A notinha não recebe este evento direto.',
          why: 'Para substituir, envie uma DPS nova com o grupo subst. O sistema cancela a nota antiga sozinho.',
        })
      }
      const done = invoice.events.find((event) => event.code !== '101103')
      const repeated = invoice.events.find((event) => event.code === code)
      const bound = done ?? repeated
      if (bound && code !== '105102') {
        const kind = code === '101103' ? 'E0848' : 'E0840'
        found.push({
          code: kind,
          message: MESSAGES[kind].replace('<nome_evento_vinculado_a_NFS-e>', bound.name),
          why: done
            ? 'A nota já está cancelada. Se você estava tentando de novo, o primeiro pedido deu certo: marque como cancelada no seu sistema.'
            : 'Já existe um pedido de análise para esta nota.',
        })
      }
      return found
    })
    if (!invoice || !code) throw new Error('unreachable')
    if (code === '101101' && refuse()) {
      invoice.cancellation = 'refused'
      this.emit('change')
      throw new Refused(
        reject(
          'E0822',
          'Falha escolhida na notinha. A nota continua valendo: o seu sistema não pode marcar como cancelada. No serviço real, o prazo é do município.',
        ),
      )
    }
    const request = source.slice(root.start, root.end)
    const text = read(info, `e${code}/xMotivo`)
    const event = this.#register(invoice, code, request, layout, text, new Date())
    if (code === '101101') invoice.cancellation = 'lost'
    this.emit('change')
    return { invoice, event, notices }
  }

  #register(
    invoice: Invoice,
    code: EventCode,
    request: string,
    layout: Layout,
    reason: string,
    at: Date,
  ): EventRecord {
    const documentNumber = ++this.#documentNumber
    const sequence = 1
    const event: EventRecord = {
      code,
      name: EVENTS[code],
      sequence,
      layout,
      at: at.toISOString(),
      reason,
      documentNumber,
      xml: buildEvent({
        request,
        layout,
        key: invoice.key,
        code,
        sequence,
        documentNumber,
        at,
        application: APPLICATION,
        signer: this.signer,
      }),
    }
    invoice.events.push(event)
    if (code !== '101103') invoice.status = 'cancelled'
    this.#publish(invoice.key, event)
    return event
  }

  #publish(key: string, event?: EventRecord): void {
    this.documents.push({ nsu: this.documents.length + 1, key, ...(event && { event }) })
  }

  /**
   * Finds the sale that a DPS belongs to. A DPS with the same id, or with the same customer, value,
   * service and date, counts as a retry while the client has no invoice it knows about.
   */
  #attempt(info: XmlElement): Sale {
    const get = (path: string) => read(info, path)
    const customer = get('toma/CNPJ') || get('toma/CPF') || get('toma/NIF') || get('toma/xNome')
    const fingerprint = JSON.stringify([
      issuerOf(info),
      customer,
      get('valores/vServPrest/vServ'),
      get('serv/cServ/cTribNac'),
      get('serv/cServ/xDescServ'),
      get('dCompet'),
      get('subst/chSubstda'),
    ])
    const id = `id:${attribute(info, 'Id') ?? ''}`
    const retried = this.sales.get(this.#fingerprints.get(id) ?? 0)
    const similar = this.sales.get(this.#fingerprints.get(fingerprint) ?? 0)
    const open = similar?.keys.every((key) => !this.invoices.get(key)!.known) && similar
    let sale = retried ?? (open || undefined)
    if (!sale) {
      sale = {
        id: ++this.#saleId,
        customer: get('toma/xNome') || customer || 'Tomador não informado',
        amount: totals(info, this.taxRate).service,
        description: get('serv/cServ/xDescServ'),
        attempts: 0,
        keys: [],
      }
      this.sales.set(sale.id, sale)
    }
    this.#fingerprints.set(id, sale.id)
    this.#fingerprints.set(fingerprint, sale.id)
    sale.attempts++
    this.emit('change')
    return sale
  }
}

/** Parses a document and checks what the reception checks before reading any field. */
function open(source: string, expected: 'DPS' | 'pedRegEvento') {
  let root: XmlElement
  try {
    root = parseXml(source)
  } catch (error) {
    if (!(error instanceof XmlError)) throw error
    throw new Refused(reject('E1226', `${error.message}.`))
  }
  const encoding = /^\uFEFF?<\?xml[^>]*encoding\s*=\s*["']([^"']+)/.exec(source)?.[1]
  if (encoding && !/^utf-?8$/i.test(encoding)) {
    throw new Refused(reject('E1229', `O cabeçalho do XML diz ${encoding}. Troque por UTF-8.`))
  }
  if (root.local !== expected) {
    const why = `Aqui entra <${expected}> e veio <${root.local}>.`
    throw new Refused(reject('E1242', why))
  }
  for (const { prefix, local } of walk(root)) {
    if (!prefix) continue
    const why = `Escreva <${local}> no lugar de <${prefix}:${local}> e declare o endereço com xmlns, sem prefixo. Vale também para a assinatura.`
    throw new Refused(reject('E1228', why))
  }
  if (root.ns !== NFSE_NS) {
    throw new Refused(reject('E1235', `Falta xmlns="${NFSE_NS}" em <${expected}>.`))
  }
  const version = attribute(root, 'versao') ?? ''
  const layout = (version === '1.00' ? '1.01' : version) as Layout
  if (!LAYOUTS.includes(layout)) {
    const why = `O atributo versao de <${expected}> é "${version}". A notinha aceita ${LAYOUTS.join(' e ')}.`
    throw new Refused(reject('E1235', why))
  }
  const [info] = elements(root)
  const name = expected === 'DPS' ? 'infDPS' : 'infPedReg'
  if (info?.local !== name) throw new Refused(reject('E1235', `Falta <${name}> em <${expected}>.`))
  return { root, layout }
}

/** Shape first, then signature and business rules together, and returns the notices. */
function checkBody(
  root: XmlElement,
  info: XmlElement,
  layout: Layout,
  rules: () => Rejection[],
): string[] {
  const { problems, unchecked } = checkShape(root, layout)
  if (problems.length) {
    const shown = problems.slice(0, 12)
    const more = problems.length - shown.length
    throw new Refused(
      reject('E1235', shown.join(' ') + (more > 0 ? ` E mais ${more} problemas.` : '')),
    )
  }
  const signature = checkSignature(root, info)
  const found = rules()
  if (signature.problem) found.push(reject(SIGNATURE_CODES[signature.problem], signature.detail))
  if (found.length) throw new Refused(...found)
  const notices = [...signature.notices]
  if (unchecked.length) {
    notices.push(`A notinha não confere por dentro: ${[...new Set(unchecked)].join(', ')}.`)
  }
  const issuer = root.local === 'DPS' ? issuerOf(info).document : read(info, 'CNPJAutor')
  if (signature.owner && issuer && signature.owner.slice(0, 8) !== issuer.slice(0, 8)) {
    notices.push(
      'O certificado que assinou não é do emitente. O serviço real pode recusar; aqui passa, para você testar sem o certificado da empresa.',
    )
  }
  return notices
}
