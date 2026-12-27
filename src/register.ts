/**
 * Sends the calls your app makes to the government's test environment to the notinha instead, and
 * refuses calls to the production one. Use it with `node --import notinha/register app.js`.
 * It diverts `fetch` and `node:https`, which most libraries use. What opens its own connections, such
 * as the `undici` package, is stopped before it leaves, for both environments.
 */
import http, { type ClientRequest, type RequestOptions } from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { Socket } from 'node:net'
import tls from 'node:tls'

const TEST_HOSTS = new Set([
  'sefin.producaorestrita.nfse.gov.br',
  'adn.producaorestrita.nfse.gov.br',
])
const GOVERNMENT = /(^|\.)nfse\.gov\.br$/

if (process.env['NODE_ENV'] === 'production') {
  throw new Error('notinha/register é só para desenvolvimento: NODE_ENV está em "production".')
}

const target = new URL(process.env['NOTINHA_URL'] ?? 'http://localhost:4050')
if (GOVERNMENT.test(target.hostname)) {
  throw new Error('NOTINHA_URL aponta para o governo. Use o endereço da notinha no seu computador.')
}
/**
 * A Node.js process that the app opens gets this too. Without it, `spawn('node', ...)` would call
 * the real service.
 */
const load = `--import ${import.meta.url}`
const nodeOptions = process.env['NODE_OPTIONS'] ?? ''
if (!nodeOptions.includes(load)) process.env['NODE_OPTIONS'] = `${nodeOptions} ${load}`.trim()

const explain = (cause: unknown) =>
  new Error(`Não encontrei a notinha em ${target.origin}. Rode "npx notinha" antes.`, { cause })

const plain = (hostname: string) => hostname.toLowerCase().replace(/\.$/, '')
const isGovernment = (hostname: string) => GOVERNMENT.test(plain(hostname))

const blocked = (hostname: string) =>
  new Error(
    `A notinha barrou uma chamada para ${plain(hostname)}, ` +
      (TEST_HOSTS.has(plain(hostname))
        ? `porque ela só desvia as feitas com fetch ou node:https. Em desenvolvimento, use um deles ou mande a chamada para ${target.origin}.`
        : 'que não é o ambiente de testes. Configure o seu sistema para homologação (produção restrita).'),
  )

/** True to divert the call, false to leave it alone. Production never goes through. */
function diverts(hostname: string): boolean {
  if (TEST_HOSTS.has(plain(hostname))) return true
  if (isGovernment(hostname)) throw blocked(hostname)
  return false
}

const originalFetch = globalThis.fetch

globalThis.fetch = async (input, init) => {
  const address = input instanceof Request ? input.url : String(input)
  const url = URL.canParse(address) ? new URL(address) : undefined
  if (!url || !diverts(url.hostname)) return originalFetch(input, init)
  const local = new URL(url.pathname + url.search, target)
  // A dispatcher usually exists only to present the certificate, and here nobody asks for one.
  const { dispatcher: _, ...options } = (init ?? {}) as RequestInit & { dispatcher?: unknown }
  try {
    return await (input instanceof Request
      ? originalFetch(new Request(local, input), options)
      : originalFetch(local, options))
  } catch (error) {
    const { cause } = error as { cause?: NodeJS.ErrnoException }
    // Timeouts and answers cut on purpose keep their own error.
    if (cause?.code !== 'ECONNREFUSED') throw error
    throw explain(error)
  }
}

type Callback = (response: http.IncomingMessage) => void

const originalRequest = https.request

function request(...args: unknown[]): ClientRequest {
  const [first, second] = args
  const address = typeof first === 'string' || first instanceof URL ? new URL(first) : undefined
  const given = (address ? second : first) as RequestOptions | Callback | undefined
  const options: RequestOptions = typeof given === 'object' ? given : {}
  const hostname = options.hostname ?? options.host ?? address?.hostname ?? ''
  if (!diverts(hostname.replace(/:\d+$/, ''))) {
    return Reflect.apply(originalRequest, https, args) as ClientRequest
  }
  const callback = args.findLast((item) => typeof item === 'function') as Callback | undefined
  const headers = Array.isArray(options.headers)
    ? options.headers
    : Object.fromEntries(
        Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'host'),
      )
  // The certificate and its password stay behind: only these fields go on.
  const call = http.request(
    {
      method: options.method,
      timeout: options.timeout,
      signal: options.signal,
      path: options.path ?? (address ? address.pathname + address.search : '/'),
      protocol: 'http:',
      hostname: target.hostname.replace(/^\[|\]$/g, ''),
      port: target.port || 80,
      headers,
    },
    callback,
  )
  call.prependOnceListener('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'ECONNREFUSED') error.message = explain(error).message
  })
  return call
}

https.request = request as typeof https.request
https.get = ((...args: unknown[]) => {
  const call = request(...args)
  call.end()
  return call
}) as typeof https.get

/**
 * `undici` and `node:http2` open their own connections, without `fetch` or `node:https`. Those can
 * not be diverted, so they fail here, by the name they look for or the one they ask the certificate
 * for, which is how a proxy tells where the call goes.
 */
const refuse = (socket: Socket, name: string) => socket.destroy(blocked(name))

const connectSocket = Socket.prototype.connect
Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
  // `net.connect` and `tls.connect` already read the arguments, and leave them in a list.
  const [options, second] = (Array.isArray(args[0]) ? args[0] : args) as unknown[]
  const host = typeof options === 'object' ? (options as { host?: unknown } | null)?.host : second
  if (typeof host === 'string' && isGovernment(host)) return refuse(this, host)
  return Reflect.apply(connectSocket, this, args) as Socket
} as typeof connectSocket

const connectTls = tls.connect
tls.connect = ((...args: unknown[]) => {
  for (const item of args) {
    const name = (item as tls.ConnectionOptions | null | undefined)?.servername
    if (typeof name === 'string' && isGovernment(name)) return refuse(new Socket(), name)
  }
  return Reflect.apply(connectTls, tls, args) as tls.TLSSocket
}) as typeof connectTls
syncBuiltinESMExports()
