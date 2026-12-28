import { readFile } from 'node:fs/promises'
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { isIP, type AddressInfo } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { handle, type ApiRequest } from './api.ts'
import { createTestKit, type TestKit } from './certificate.ts'
import { sampleCancellation, sampleDps } from './sample.ts'
import { FAILURES, Simulator, type FailureName, type Invoice, type Options } from './simulator.ts'
import { VERSION } from './version.ts'

const PANEL = new URL('../panel/', import.meta.url)
const FILES: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/panel.css': ['panel.css', 'text/css; charset=utf-8'],
  '/panel.js': ['panel.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/scene.webp': ['scene.webp', 'image/webp'],
  '/onest.woff2': ['onest.woff2', 'font/woff2'],
  '/unbounded.woff2': ['unbounded.woff2', 'font/woff2'],
}
/** Always this computer. There is no option to listen anywhere else. */
const HOST = '127.0.0.1'
const MAX_BODY = 2_000_000
/** The panel gets the whole state on every change, so it only shows the latest. */
const MAX_SHOWN = 100

export interface StartOptions extends Options {
  /** 0 picks a free port. Default: 4050. */
  port?: number
  /** Also opens the API in HTTPS, asking for a client certificate. */
  https?: boolean | Pick<TestKit, 'authority' | 'server'>
  /** 0 picks a free port. Default: 4051. */
  httpsPort?: number
}

export interface Notinha {
  url: string
  /** The HTTPS address, when it is on. */
  httpsUrl?: string
  /** The test certificates in use, when HTTPS is on. */
  certificates?: Pick<TestKit, 'authority' | 'server'> & Partial<TestKit>
  simulator: Simulator
  close(): Promise<void>
}

export async function start(options: StartOptions = {}): Promise<Notinha> {
  const { port = 4050, https = false, httpsPort = 4051, ...rest } = options
  const simulator = new Simulator(rest)
  const listener =
    (secure: boolean): RequestListener =>
    (request, response) => {
      // Browsers and some HTTP libraries send a POST again by themselves when a reused connection
      // drops. With a new connection for each call, a lost answer is lost only once.
      response.setHeader('connection', 'close')
      void route(simulator, request, response, secure).catch((error: unknown) => {
        if (response.headersSent) return response.destroy()
        const status = error instanceof HttpError ? error.status : 500
        json(response, status, { message: (error as Error).message })
      })
    }
  const servers: Server[] = []
  const close = async () => {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
            server.closeAllConnections()
          }),
      ),
    )
  }
  const open = async (server: Server, at: number) => {
    await listen(server, at)
    servers.push(server)
    return (server.address() as AddressInfo).port
  }

  const url = `http://localhost:${await open(createServer(listener(false)), port)}`
  if (!https) return { url, simulator, close }
  try {
    const certificates = https === true ? createTestKit() : https
    const { server, authority } = certificates
    const secure = createSecureServer(
      {
        cert: server.certificate,
        key: server.key,
        ca: authority,
        requestCert: true,
        // Any company certificate is fine here: only its presence and its dates are checked.
        rejectUnauthorized: false,
      },
      listener(true),
    )
    const httpsUrl = `https://localhost:${await open(secure, httpsPort)}`
    return { url, httpsUrl, certificates, simulator, close }
  } catch (error) {
    await close()
    throw error
  }
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function route(
  simulator: Simulator,
  request: IncomingMessage,
  response: ServerResponse,
  secure: boolean,
): Promise<void> {
  const started = performance.now()
  const url = new URL(request.url ?? '/', 'http://localhost')
  const method = request.method ?? 'GET'
  const path = decodePath(url.pathname)

  guardHost(request)
  if (path.startsWith('/_/')) {
    guardOrigin(request)
    return panelApi(simulator, method, path.slice(3), request, response)
  }
  const file = FILES[path]
  if (file && method === 'GET') return sendFile(response, ...file)
  // A page open in the same browser could post here without asking. Real clients send no origin.
  if (method !== 'GET' && method !== 'HEAD') guardOrigin(request)

  const certificate = secure ? certificateProblem(request.socket as TLSSocket) : undefined
  const call: ApiRequest = {
    method,
    path,
    query: url.searchParams,
    body: await readBody(request),
    ...(certificate && { certificate }),
  }
  const reply = handle(simulator, call)
  if (!reply) {
    return json(response, 404, {
      message: `Não existe ${method} ${path}. O painel fica em / e a API em /SefinNacional.`,
    })
  }

  const { log, status, waitMs = 0 } = reply
  const exchange = simulator.record({
    at: new Date().toISOString(),
    method,
    path,
    status: waitMs ? 0 : status,
    ms: Math.round(performance.now() - started),
    ...log,
    rejections: log.rejections ?? [],
    notices: log.notices ?? [],
  })
  if (reply.cut) return void request.socket.destroy()
  if (waitMs) {
    const gone = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), waitMs)
      timer.unref()
      response.once('close', () => {
        clearTimeout(timer)
        resolve(true)
      })
    })
    exchange.ms = Math.round(performance.now() - started)
    if (gone) {
      exchange.summary += ', mas o seu sistema desistiu de esperar'
      simulator.emit('change')
      return
    }
    exchange.status = status
    simulator.emit('change')
  }
  response.once('close', () => {
    if (response.writableFinished) reply.delivered?.()
  })
  json(response, status, reply.body, reply.headers, method === 'HEAD')
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path).replace(/(.)\/+$/, '$1')
  } catch {
    throw new HttpError(400, 'Endereço inválido.')
  }
}

/** Looks at the client certificate and forgets it: it is never kept, logged or shown. */
function certificateProblem(socket: TLSSocket): 'missing' | 'expired' | undefined {
  const { valid_from: from, valid_to: to } = socket.getPeerCertificate()
  if (!from || !to) return 'missing'
  const now = Date.now()
  return now < Date.parse(from) || now > Date.parse(to) ? 'expired' : undefined
}

/**
 * A website can point its own domain at this computer and talk to local servers through the
 * browser. Such a request carries that domain, so only names it could not own are accepted.
 */
function guardHost(request: IncomingMessage): void {
  const asked = (request.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
  const name = asked.replace(/^\[|\]$/g, '')
  const safe = !name.includes('.') || name.endsWith('.localhost') || name === 'host.docker.internal'
  if (safe || isIP(name)) return
  throw new HttpError(
    403,
    `A notinha não atende pelo nome "${name}". Use o endereço que o terminal mostrou.`,
  )
}

/** Keeps other websites open in the same browser away from the simulator. */
function guardOrigin({ headers }: IncomingMessage): void {
  if (!headers.origin || headers.origin.replace(/^https?:\/\//, '') === headers.host) return
  throw new HttpError(403, 'Este pedido veio de outro site. Use o endereço que o terminal mostrou.')
}

async function panelApi(
  simulator: Simulator,
  method: string,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (method === 'GET') {
    if (path === 'state') return json(response, 200, snapshot(simulator))
    if (path === 'events') return stream(simulator, response)
    const [what, key = '', which] = path.split('/')
    const invoice = what === 'xml' ? simulator.invoices.get(key) : undefined
    const xml = which ? invoice?.events[Number(which)]?.xml : invoice?.xml
    if (xml) {
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      return void response.end(hideCertificates(xml))
    }
    return json(response, 404, { message: 'Não encontrado.' })
  }
  if (method !== 'POST') return json(response, 404, { message: 'Não encontrado.' })
  if (!/^application\/json/.test(request.headers['content-type'] ?? '')) {
    return json(response, 415, { message: 'Envie JSON.' })
  }
  const body = ((await readBody(request)) ?? {}) as Record<string, unknown>
  if (path === 'failure') {
    const { name, times, seconds } = body
    try {
      if (!name) simulator.heal()
      else {
        simulator.fail(name as FailureName, {
          times: times === 'sempre' ? Infinity : Number(times ?? 1),
          seconds: Number(seconds ?? 30),
        })
      }
    } catch (error) {
      throw new HttpError(400, (error as Error).message)
    }
    return json(response, 200, snapshot(simulator))
  }
  if (path === 'reset') {
    simulator.reset()
    return json(response, 200, snapshot(simulator))
  }
  // The panel's own buttons use the same API your system does, and get the same failures.
  if (path === 'sample') return json(response, 200, { packed: sampleDps(simulator) })
  if (path === 'sample-cancellation') {
    const invoice = simulator.invoices.get(String(body['key']))
    if (!invoice) throw new HttpError(404, 'Nota não encontrada.')
    return json(response, 200, { packed: sampleCancellation(invoice) })
  }
  json(response, 404, { message: 'Não encontrado.' })
}

/** The signing certificates inside the documents are not needed on the screen. */
const hideCertificates = (xml: string) =>
  xml.replace(/(<X509Certificate>)[^<]*/g, '$1certificado oculto')

export function snapshot(simulator: Simulator) {
  const { failure } = simulator
  const show = ({ xml: _, events, ...invoice }: Invoice) => ({
    ...invoice,
    events: events.map(({ xml: _, ...event }) => event),
  })
  return {
    version: VERSION,
    failures: FAILURES,
    failure: failure && {
      ...failure,
      times: Number.isFinite(failure.times) ? failure.times : 'sempre',
    },
    invoices: [...simulator.invoices.values()].slice(-MAX_SHOWN).reverse().map(show),
    sales: [...simulator.sales.values()]
      .slice(-MAX_SHOWN)
      .reverse()
      .map((sale) => ({ ...sale, verdict: simulator.verdict(sale) })),
    exchanges: simulator.exchanges.slice(-MAX_SHOWN).reverse(),
  }
}

function stream(simulator: Simulator, response: ServerResponse): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  let queued = false
  const send = () => {
    if (queued) return
    queued = true
    setImmediate(() => {
      queued = false
      response.write(`data: ${JSON.stringify(snapshot(simulator))}\n\n`)
    })
  }
  send()
  simulator.on('change', send)
  response.on('close', () => simulator.off('change', send))
}

async function sendFile(response: ServerResponse, file: string, type: string): Promise<void> {
  const content = await readFile(new URL(file, PANEL))
  response.writeHead(200, {
    'content-type': type,
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
  })
  response.end(content)
}

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  empty = false,
): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers })
  response.end(empty ? undefined : JSON.stringify(body))
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    // The rest is read and dropped, so that the client gets an answer and not a cut connection.
    if (size <= MAX_BODY) chunks.push(chunk)
  }
  if (size > MAX_BODY) throw new HttpError(413, 'O corpo passa de 2 MB.')
  const raw = Buffer.concat(chunks).toString()
  try {
    return raw.trim() ? (JSON.parse(raw) as unknown) : undefined
  } catch {
    // The API answers a body it cannot read with E1225, like any other wrong content.
    return undefined
  }
}
