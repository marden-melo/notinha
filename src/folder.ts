import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createTestKit, TEST_PASSWORD, type TestKit } from './certificate.ts'

export const FOLDER = 'notinha-certificados'

const README = `Certificados de teste criados pela notinha. Nenhum deles tem validade.

empresa.pfx    certificado da empresa inventada, senha: ${TEST_PASSWORD}
empresa.pem    o mesmo certificado, com a chave, em PEM
ac.pem         autoridade que assinou os outros dois
servidor.pem   usado pela notinha quando você liga o --https

Eles valem por um ano. Para criar outros, apague esta pasta e rode de novo:
npx notinha certificado
`

/** Writes the test certificates in a new folder. It never overwrites one that is there. */
export function writeKit(cnpj?: string): string {
  const folder = resolve(FOLDER)
  if (existsSync(folder)) {
    throw new Error(`A pasta ${FOLDER} já existe. Apague ou mude o nome dela para criar outra.`)
  }
  const { authority, server, company } = createTestKit(cnpj)
  mkdirSync(folder)
  const write = (name: string, content: string | Buffer, mode = 0o644) =>
    writeFileSync(join(folder, name), content, { mode })
  // Test keys are worthless, but nobody wants a key in the history of a repository.
  write('.gitignore', '*\n')
  write('LEIA-ME.txt', README)
  write('ac.pem', authority)
  write('servidor.pem', server.certificate + server.key, 0o600)
  write('empresa.pem', company.certificate + company.key, 0o600)
  write('empresa.pfx', company.pfx, 0o600)
  return folder
}

/** Reads what the HTTPS server needs, creating the folder the first time. */
export function readServerKit(): Pick<TestKit, 'authority' | 'server'> {
  const folder = existsSync(FOLDER) ? resolve(FOLDER) : writeKit()
  const text = readFileSync(join(folder, 'servidor.pem'), 'utf8')
  const [certificate = ''] = /-----BEGIN CERTIFICATE[\s\S]+?END CERTIFICATE-----\n/.exec(text) ?? []
  return {
    authority: readFileSync(join(folder, 'ac.pem'), 'utf8'),
    server: { certificate, key: text.slice(certificate.length) },
  }
}
