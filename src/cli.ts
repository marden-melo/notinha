#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { parseArgs, styleText } from 'node:util'
import { TEST_CNPJ, TEST_PASSWORD } from './certificate.ts'
import { FOLDER, readServerKit, writeKit } from './folder.ts'
import { isCnpj } from './ids.ts'
import { start } from './server.ts'
import { FAILURES, type FailureName } from './simulator.ts'
import { VERSION } from './version.ts'

const HELP = `
  notinha: a API da NFS-e Nacional no seu computador, de mentira

  Uso
    npx notinha                abre o simulador e o painel
    npx notinha certificado    cria um certificado de teste, sem validade

  Opções
    -p, --porta N         porta do simulador e do painel (padrão: 4050)
        --https           abre também em HTTPS, que pede certificado de cliente
        --porta-https N   porta do HTTPS (padrão: a do simulador mais 1)
    -f, --falha NOME      faz o próximo envio dar errado
        --vezes N         quantos envios dão errado: um número ou sempre (padrão: 1)
        --segundos N      espera da falha lenta e da limite (padrão: 30)
        --iss N           alíquota usada quando a DPS não traz (padrão: 5)
        --cnpj C          no comando certificado: o CNPJ da empresa de teste
        --sem-abrir       não abre o painel no navegador
    -h, --help            mostra esta ajuda
    -v, --version         mostra a versão

  Falhas
    sem-resposta            emite a nota, mas a resposta não chega
    lenta                   emite a nota e demora para responder
    erro-500                emite a nota e responde erro 500
    fora-do-ar              responde 503 e não emite
    limite                  responde 429 e não emite
    duplicada               emite a nota e responde que a DPS já foi usada
    cancelamento-recusado   recusa o cancelamento por prazo

  Nada aqui tem valor fiscal, e nada sai do seu computador.
`

class UsageError extends Error {}

const color = (style: 'dim' | 'bold' | 'yellow', text: string) =>
  styleText(style, text, { stream: process.stdout })

async function main(args: string[]): Promise<number> {
  const { values, positionals } = parse(args)
  if (values.help) return (console.log(HELP), 0)
  if (values.version) return (console.log(VERSION), 0)
  const [command, ...extra] = positionals
  if ((command && command !== 'certificado') || extra.length) {
    throw new UsageError(`Não conheço o comando "${positionals.join(' ')}".`)
  }
  if (command === 'certificado') return certificate(values.cnpj)
  if (values.cnpj) throw new UsageError('--cnpj só vale no comando certificado.')

  const failure = values.falha as FailureName | undefined
  if (failure && !FAILURES.includes(failure)) {
    throw new UsageError(`Não conheço a falha "${failure}". Use: ${FAILURES.join(', ')}.`)
  }
  const port = Math.trunc(number(values.porta, 'porta', 0, 65535, 4050))
  const httpsPort = Math.trunc(
    number(values['porta-https'], 'porta-https', 0, 65535, port && port + 1),
  )
  const times =
    values.vezes === 'sempre' ? Infinity : Math.trunc(number(values.vezes, 'vezes', 1, 1000, 1))
  const service = await start({
    port,
    httpsPort,
    ...(values.https && { https: readServerKit() }),
    ...(failure && { failure }),
    times,
    seconds: number(values.segundos, 'segundos', 0, 3600, 30),
    taxRate: number(values.iss, 'iss', 0, 5, 5),
  }).catch((error: NodeJS.ErrnoException & { port?: number }) => {
    if (error.code !== 'EADDRINUSE') throw error
    const busy = error.port ?? port
    const option = busy === port ? '--porta' : '--porta-https'
    throw new UsageError(`A porta ${busy} está ocupada. Escolha outra com ${option} ${busy + 10}.`)
  })
  // Before the message that says how to turn it off, so that it already works by then.
  const stopped = new Promise<void>((resolve) => {
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })
  const line = (label: string, text: string) => `  ${label.padEnd(15)}${text}\n`
  console.log(
    `\n  ${color('bold', 'notinha')} ligada. Nada aqui tem valor fiscal.\n\n` +
      line('Painel', service.url) +
      line('Sefin Nacional', `${service.url}/SefinNacional`) +
      line('ADN', `${service.url}/contribuintes`) +
      (service.httpsUrl
        ? line('Com HTTPS', `${service.httpsUrl}/SefinNacional`) +
          line('', color('dim', `certificados em ${FOLDER}, senha ${TEST_PASSWORD}`))
        : '') +
      (failure
        ? line(
            'Falha ligada',
            color('yellow', `${failure}, ${times === Infinity ? 'sempre' : `${times}x`}`),
          )
        : '') +
      `\n  ${color('dim', 'Ctrl+C desliga e esquece todas as notas.')}\n`,
  )
  if (!values['sem-abrir'] && process.stdout.isTTY && !process.env['CI']) open(service.url)
  await stopped
  await service.close()
  return 0
}

function certificate(text = TEST_CNPJ): number {
  const cnpj = text.replace(/[./-]/g, '').toUpperCase()
  if (!isCnpj(cnpj)) throw new UsageError(`O CNPJ "${text}" não é válido.`)
  writeKit(cnpj)
  console.log(`
  Certificado de teste criado, ${color('bold', 'sem validade nenhuma')}.

  Arquivo  ${FOLDER}/empresa.pfx
  Senha    ${TEST_PASSWORD}
  CNPJ     ${cnpj}

  ${color('dim', 'Serve para assinar notas de teste. Nenhum sistema de verdade aceita.')}
`)
  return 0
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        porta: { type: 'string', short: 'p' },
        https: { type: 'boolean' },
        'porta-https': { type: 'string' },
        falha: { type: 'string', short: 'f' },
        vezes: { type: 'string' },
        segundos: { type: 'string' },
        iss: { type: 'string' },
        cnpj: { type: 'string' },
        'sem-abrir': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    })
  } catch (error) {
    const [, name] = /'(-[^' ]*)/.exec((error as Error).message) ?? []
    throw new UsageError(name ? `Confira a opção ${name}.` : (error as Error).message)
  }
}

function number(
  text: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (text === undefined) return fallback
  const value = Number(text.replace(',', '.'))
  if (text.trim() && value >= min && value <= max) return value
  throw new UsageError(`--${name} precisa ser um número de ${min} a ${max}.`)
}

function open(url: string): void {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  const child = spawn(command as string, args as string[], { stdio: 'ignore', detached: true })
  child.on('error', () => undefined)
  child.unref()
}

main(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(`\n  ${(error as Error).message}`)
    if (error instanceof UsageError) console.error('  Veja as opções com: npx notinha --help')
    console.error()
    process.exitCode = error instanceof UsageError ? 2 : 1
  },
)
