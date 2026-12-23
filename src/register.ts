/**
 * Sends the calls your app makes to the government's test environment to the notinha instead, and
 * refuses calls to the production one. Use it with `node --import notinha/register app.js`.
 * It covers `fetch` and `node:https`, which most libraries use.
 */
import http, { type ClientRequest, type RequestOptions } from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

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
const explain = (cause: unknown) =>
  new Error(`Não encontrei a notinha em ${target.origin}. Rode "npx notinha" antes.`, { cause })

/** True to divert the call, false to leave it alone. Production never goes through. */
function diverts(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '')
  if (TEST_HOSTS.has(name)) return true
  if (!GOVERNMENT.test(name)) return false
  throw new Error(
    `A notinha barrou uma chamada para ${name}, que não é o ambiente de testes. Configure o seu sistema para homologação (produção restrita).`,
  )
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
syncBuiltinESMExports()
