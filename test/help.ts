import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  createCancellation,
  createDps,
  start,
  type DpsInput,
  type StartOptions,
} from '../src/index.ts'

// `localhost` has two addresses, and a busy machine needs more than 250 ms to connect to one.
setDefaultAutoSelectFamilyAttemptTimeout(10_000)

export const packed = (xml: string) => gzipSync(xml).toString('base64')
export const unpacked = (text: unknown) =>
  gunzipSync(Buffer.from(text as string, 'base64')).toString()

export interface Problem {
  codigo?: string
  descricao: string
  complemento: string
}

export interface Answer {
  status: number
  headers: Headers
  body: {
    chaveAcesso: string
    idDps: string
    nfseXmlGZipB64: string
    eventoXmlGZipB64: string
    erros: Problem[]
    erro: Problem[] & Problem
    [name: string]: unknown
  }
}

/** A notinha on a free port, and a small client for it. */
export async function open(options: StartOptions = {}) {
  const notinha = await start({ port: 0, ...options })
  const call = async (path: string, init?: RequestInit): Promise<Answer> => {
    const response = await fetch(notinha.url + path, init)
    const text = await response.text()
    const body = (text ? JSON.parse(text) : {}) as Answer['body']
    return { status: response.status, headers: response.headers, body }
  }
  const post = (path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return {
    ...notinha,
    call,
    post,
    send: (xml: string) => post('/SefinNacional/nfse', { dpsXmlGZipB64: packed(xml) }),
    issue: (input?: DpsInput) =>
      post('/SefinNacional/nfse', { dpsXmlGZipB64: packed(createDps(input)) }),
    cancel: (key: string, xml = createCancellation({ key })) =>
      post(`/SefinNacional/nfse/${key}/eventos`, { pedidoRegistroEventoXmlGZipB64: packed(xml) }),
    verdicts: () =>
      [...notinha.simulator.sales.values()].map((sale) => notinha.simulator.verdict(sale)),
  }
}

export const codes = ({ body }: Answer) => (body.erros ?? body.erro).map(({ codigo }) => codigo)

export async function until(done: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
