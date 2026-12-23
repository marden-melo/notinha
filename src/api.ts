/** The addresses of Sefin Nacional and of the contributor side of ADN (the national database). */
import { isoInBrazil, KEY } from './ids.ts'
import type { EventCode } from './nfse.ts'
import { reject, type Rejection } from './rules.ts'
import {
  APPLICATION,
  pack,
  Refused,
  type EventRecord,
  type Exchange,
  type FailureName,
  type Invoice,
  type Simulator,
} from './simulator.ts'

export interface ApiRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
  /** With mTLS on: what is wrong with the client certificate, if anything. */
  certificate?: 'missing' | 'expired'
}

export interface ApiReply {
  status: number
  body?: unknown
  headers?: Record<string, string>
  /** Answers only after this time. */
  waitMs?: number
  /** Closes the connection without any answer. */
  cut?: boolean
  /** Runs once the client has really received the answer. */
  delivered?: () => void
  log: Pick<Exchange, 'summary'> &
    Partial<Pick<Exchange, 'rejections' | 'notices' | 'failure' | 'key' | 'sale'>>
}

const LOT = 50

const envelope = () => ({
  tipoAmbiente: 2,
  versaoAplicativo: APPLICATION,
  dataHoraProcessamento: isoInBrazil(new Date()),
})

const show = ({ code, message, why }: Rejection) => ({
  ...(code && { codigo: code }),
  descricao: message,
  complemento: why,
})

const codes = (rejections: Rejection[]) => {
  const list = [...new Set(rejections.map(({ code }) => code).filter(Boolean))]
  return list.length ? `: ${list.join(', ')}` : ''
}

/** Removes what comes before the resource and says which of the two services was called. */
function locate(path: string): { adn: boolean; parts: string[] } {
  let parts = path.split('/').filter(Boolean)
  let adn = false
  if (/^sefinnacional$/i.test(parts[0] ?? '')) {
    parts = parts.slice(1)
    if (/^v2$/i.test(parts[0] ?? '')) parts = parts.slice(1)
  } else if (/^(contribuintes|adn)$/i.test(parts[0] ?? '')) {
    parts = parts.slice(1)
    adn = true
  } else if (/^v2$/i.test(parts[0] ?? '')) {
    parts = parts.slice(1)
  }
  // Without a prefix, only the capital letters tell /NFSe of ADN from /nfse of Sefin.
  adn ||= /^dfe$/i.test(parts[0] ?? '') || parts[0] === 'NFSe'
  return { adn, parts }
}

/** Answers a call, or returns null when the path is not one of the service. */
export function handle(simulator: Simulator, request: ApiRequest): ApiReply | null {
  const { adn, parts } = locate(request.path)
  const [resource = '', id = '', action = '', ...rest] = parts
  const { method } = request
  const kind = resource.toLowerCase()
  if (kind === 'parametrizacao' || kind === 'danfse' || kind === 'decisao-judicial') {
    return notSimulated(request)
  }
  if (!['nfse', 'dps', 'dfe'].includes(kind)) return null

  if (request.certificate) return withoutCertificate(request.certificate, method)
  if (adn) {
    if (method !== 'GET') return notSimulated(request)
    if (kind === 'dfe' && action === '') return distribute(simulator, id, request.query)
    if (kind === 'dfe' && /^primeironsu$/i.test(id)) return firstOf(simulator, action)
    if (kind === 'nfse' && /^eventos$/i.test(action)) return documentsOf(simulator, id)
    return notSimulated(request)
  }
  if (kind === 'dps' && (method === 'GET' || method === 'HEAD') && !action) {
    return findByDps(simulator, id, method)
  }
  if (kind !== 'nfse') return notSimulated(request)
  if (method === 'POST' && !id) return issue(simulator, request.body)
  if (method === 'GET' && id && !action) return findByKey(simulator, id)
  if (/^eventos$/i.test(action)) {
    if (method === 'POST' && !rest.length) return postEvent(simulator, id, request.body)
    if (method === 'GET') return findEvents(simulator, id, rest)
  }
  return notSimulated(request)
}

function notSimulated({ method, path }: ApiRequest): ApiReply {
  const message = `A notinha não simula ${method} ${path}.`
  return {
    status: 501,
    body: { ...envelope(), erros: [{ descricao: message, complemento: '' }] },
    log: { summary: message },
  }
}

function withoutCertificate(problem: 'missing' | 'expired', method: string): ApiReply {
  const rejection =
    problem === 'missing'
      ? reject('E1200', 'O seu programa não apresentou certificado de cliente na conexão HTTPS.')
      : reject('E1203', 'O certificado de cliente está fora da validade.')
  if (method === 'GET' || method === 'HEAD') {
    const erro = {
      descricao: 'Não foi possível obter o certificado de cliente.',
      complemento: rejection.why,
    }
    return {
      status: 401,
      body: { ...envelope(), erro },
      log: { summary: 'Sem certificado de cliente', rejections: [rejection] },
    }
  }
  return {
    status: 403,
    body: { ...envelope(), erros: [show(rejection)] },
    log: { summary: 'Sem certificado de cliente', rejections: [rejection] },
  }
}

/** The failures that happen before the service looks at the document. */
function outage(simulator: Simulator): ApiReply | null {
  const failure = simulator.takeFailure('fora-do-ar', 'limite')
  if (!failure) return null
  const { name, seconds } = failure
  if (name === 'limite') {
    const message = 'Limite de chamadas atingido.'
    return {
      status: 429,
      headers: { 'retry-after': String(Math.ceil(seconds)) },
      body: { ...envelope(), erros: [{ descricao: message, complemento: '' }] },
      log: { summary: message, failure: name },
    }
  }
  const message = 'Serviço indisponível.'
  return {
    status: 503,
    body: { ...envelope(), erros: [{ descricao: message, complemento: '' }] },
    log: { summary: message, failure: name },
  }
}

/** The failures that happen after the document was accepted. */
function breakAnswer(simulator: Simulator, reply: ApiReply): ApiReply {
  const failure = simulator.takeFailure('sem-resposta', 'lenta', 'erro-500')
  if (!failure) return reply
  const { name, seconds } = failure
  const log = { ...reply.log, failure: name }
  if (name === 'lenta') return { ...reply, waitMs: seconds * 1000, log }
  if (name === 'sem-resposta') return { status: 0, cut: true, log }
  return {
    status: 500,
    body: { ...envelope(), erros: [{ descricao: 'Erro interno.', complemento: '' }] },
    log,
  }
}

function issue(simulator: Simulator, body: unknown): ApiReply {
  const packed = field(body, 'dpsXmlGZipB64')
  const down = outage(simulator)
  if (down) return { ...down, log: { ...down.log, sale: simulator.miss(packed) } }
  try {
    const { invoice, notices } = simulator.issue(packed)
    const { key, dpsId: id, sale, xml, number } = invoice
    const log = { summary: `Nota ${number} emitida`, notices, key, sale }
    if (simulator.takeFailure('duplicada')) {
      const why = `Esta DPS já virou uma nota. Consulte GET /dps/${id} para achar a chave.`
      const rejection = reject('E0014', why)
      return {
        status: 400,
        body: { ...envelope(), idDPS: id, erros: [show(rejection)] },
        log: { ...log, rejections: [rejection], failure: 'duplicada' satisfies FailureName },
      }
    }
    return breakAnswer(simulator, {
      status: 201,
      body: {
        ...envelope(),
        idDps: id,
        chaveAcesso: key,
        nfseXmlGZipB64: pack(xml),
        ...(notices.length && {
          alertas: notices.map((text) => ({ descricao: 'Aviso da notinha', complemento: text })),
        }),
      },
      delivered: () => simulator.learn(key),
      log,
    })
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    const { rejections, sale } = error
    return {
      status: 400,
      body: { ...envelope(), erros: rejections.map(show) },
      log: { summary: `DPS recusada${codes(rejections)}`, rejections, sale },
    }
  }
}

function postEvent(simulator: Simulator, key: string, body: unknown): ApiReply {
  const known = simulator.invoices.get(key)
  const about = known && { key, sale: known.sale }
  const down = outage(simulator)
  if (down) return { ...down, log: { ...down.log, ...about } }
  let failure: FailureName | undefined
  try {
    const packed = field(body, 'pedidoRegistroEventoXmlGZipB64')
    const { event, notices } = simulator.registerEvent(key, packed, () => {
      failure = simulator.takeFailure('cancelamento-recusado')?.name
      return failure !== undefined
    })
    return breakAnswer(simulator, {
      status: 201,
      body: { ...envelope(), eventoXmlGZipB64: pack(event.xml) },
      delivered: () => simulator.learnCancellation(key),
      log: { summary: event.name, notices, ...about },
    })
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    const { rejections } = error
    return {
      status: 400,
      // The Swagger shows one object here, but the real service sends a list.
      body: { ...envelope(), erro: rejections.map(show) },
      delivered: () => {
        if (rejections.some(({ code }) => code === 'E0840')) simulator.learnCancellation(key)
      },
      log: {
        summary: `Evento recusado${codes(rejections)}`,
        rejections,
        ...about,
        ...(failure && { failure }),
      },
    }
  }
}

function field(body: unknown, name: string): unknown {
  return body && typeof body === 'object' ? (body as Record<string, unknown>)[name] : undefined
}

function failed(status: number, message: string, why = ''): ApiReply {
  const rejection = { message, why }
  return {
    status,
    body: { ...envelope(), erro: show(rejection) },
    log: { summary: message, rejections: [rejection] },
  }
}

const FORGETS = 'A notinha esquece as notas quando desliga.'
const WRONG_KEY = 'A chave de acesso consultada deve conter 50 números.'

function findByKey(simulator: Simulator, key: string): ApiReply {
  if (!KEY.test(key)) return failed(400, WRONG_KEY, `Veio "${key.slice(0, 60)}".`)
  const invoice = simulator.invoices.get(key)
  if (!invoice) return failed(404, 'Chave de acesso não encontrada.', FORGETS)
  return {
    status: 200,
    body: { ...envelope(), chaveAcesso: key, nfseXmlGZipB64: pack(invoice.xml) },
    delivered: () => simulator.learn(key),
    log: { summary: `Consulta da nota ${invoice.number}`, key, sale: invoice.sale },
  }
}

const DPS_ID = /^(DPS)?(\d{7})([12])([0-9A-Z]{14})(\d{5})(\d{15})$/

function findByDps(simulator: Simulator, text: string, method: string): ApiReply {
  const [, , city, , document, series, number] = DPS_ID.exec(text) ?? []
  if (!city || !document || !series || !number) {
    const why = 'O identificador tem DPS + 42 posições. O DPS da frente pode faltar.'
    return failed(400, 'Identificador de DPS inválido', why)
  }
  const id = text.startsWith('DPS') ? text : `DPS${text}`
  const key = simulator.keyOf(id)
  const invoice = key && simulator.invoices.get(key)
  if (!invoice) {
    const message = 'Não foi gerada uma NFS-e com o identificador de DPS informado'
    return failed(404, message, FORGETS)
  }
  return {
    status: 200,
    body: { ...envelope(), idDps: id, chaveAcesso: key },
    delivered: () => simulator.learn(key),
    log: {
      summary: `${method === 'HEAD' ? 'Verificação' : 'Consulta'} pela DPS ${invoice.dpsNumber}`,
      key,
      sale: invoice.sale,
    },
  }
}

function findEvents(simulator: Simulator, key: string, rest: string[]): ApiReply {
  if (!KEY.test(key)) return failed(400, WRONG_KEY, `Veio "${key.slice(0, 60)}".`)
  const [code, sequence] = rest
  const invoice = simulator.invoices.get(key)
  const events = (invoice?.events ?? []).filter(
    (event) =>
      (!code || event.code === code.replace(/^e/, '')) &&
      (!sequence || event.sequence === Number(sequence)),
  )
  const [first] = events
  if (!invoice || !first) {
    const message = 'Nenhum evento encontrado para a NFS-e'
    // Seeing that there is no cancellation is also an answer, but it teaches nothing new.
    return failed(404, message, invoice ? '' : FORGETS)
  }
  const one = (event: EventRecord) => ({
    chaveAcesso: key,
    tipoEvento: event.code,
    numeroSequencial: event.sequence,
    eventoXmlGZipB64: pack(event.xml),
  })
  return {
    status: 200,
    body:
      code && sequence
        ? { ...envelope(), eventoXmlGZipB64: pack(first.xml) }
        : { ...envelope(), eventos: events.map(one) },
    delivered: () => tell(simulator, invoice, events),
    log: { summary: 'Consulta de eventos', key, sale: invoice.sale },
  }
}

function tell(simulator: Simulator, invoice: Invoice, events: EventRecord[]): void {
  simulator.learn(invoice.key)
  if (events.some(({ code }) => code !== '101103')) simulator.learnCancellation(invoice.key)
}

const ADN_EVENTS: Record<EventCode, string> = {
  '101101': 'CANCELAMENTO',
  '105102': 'CANCELAMENTO_POR_SUBSTITUICAO',
  '101103': 'SOLICITACAO_CANCELAMENTO_ANALISE_FISCAL',
}

type Entry = Simulator['documents'][number]

function lot(simulator: Simulator, found: Entry[], summary: string): ApiReply {
  const invoices = simulator.invoices
  return {
    status: found.length ? 200 : 404,
    body: {
      TipoConsulta: 'InscricaoCertificado',
      StatusProcessamento: found.length ? 'DOCUMENTOS_LOCALIZADOS' : 'NENHUM_DOCUMENTO_LOCALIZADO',
      LoteDFe: found.map(({ nsu, key, event }) => ({
        NSU: nsu,
        ChaveAcesso: key,
        TipoDocumento: event ? 'EVENTO' : 'NFSE',
        ...(event && { TipoEvento: ADN_EVENTS[event.code] }),
        ArquivoXml: pack(event?.xml ?? invoices.get(key)!.xml),
        DataHoraGeracao: event?.at ?? invoices.get(key)!.issuedAt,
      })),
      Alertas: [],
      Erros: [],
      TipoAmbiente: 'HOMOLOGACAO',
      VersaoAplicativo: APPLICATION,
      DataHoraProcessamento: isoInBrazil(new Date()),
    },
    delivered: () => {
      for (const { key, event } of found) {
        tell(simulator, invoices.get(key)!, event ? [event] : [])
      }
    },
    log: {
      summary: `${summary}: ${found.length} ${found.length === 1 ? 'documento' : 'documentos'}`,
    },
  }
}

function distribute(simulator: Simulator, text: string, query: URLSearchParams): ApiReply {
  if (!/^\d{1,15}$/.test(text)) return failed(400, `NSU inválido: "${text.slice(0, 30)}".`)
  const document = query.get('cnpjConsulta') ?? query.get('cpfConsulta')
  const max = query.get('lote') === 'false' ? 1 : LOT
  const found = simulator.documents
    .filter(({ nsu, key }) => {
      const { provider, customer } = simulator.invoices.get(key)!
      const parties = [provider.document, customer.document]
      return nsu > Number(text) && (!document || parties.includes(document))
    })
    .slice(0, max)
  return lot(simulator, found, `Documentos depois do NSU ${text}`)
}

function documentsOf(simulator: Simulator, key: string): ApiReply {
  const found = simulator.documents.filter((entry) => entry.key === key)
  return lot(simulator, found, 'Nota e eventos')
}

function firstOf(simulator: Simulator, day: string): ApiReply {
  const first = simulator.documents.find(({ key, event }) => {
    const at = event?.at ?? simulator.invoices.get(key)!.issuedAt
    return isoInBrazil(new Date(at)).startsWith(day.slice(0, 10))
  })
  if (!/^\d{4}-\d\d-\d\d/.test(day)) return failed(400, 'Data inválida. Use AAAA-MM-DD.')
  return {
    status: first ? 200 : 404,
    body: {
      StatusProcessamento: first ? 'DOCUMENTOS_LOCALIZADOS' : 'NENHUM_DOCUMENTO_LOCALIZADO',
      PrimeiroNSU: first?.nsu ?? null,
      Alertas: [],
      Erros: [],
      TipoAmbiente: 'HOMOLOGACAO',
      VersaoAplicativo: APPLICATION,
      DataHoraProcessamento: isoInBrazil(new Date()),
    },
    log: { summary: `Primeiro NSU de ${day.slice(0, 10)}` },
  }
}
