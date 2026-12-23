/**
 * Makes throwaway certificates for tests, so nobody needs a paid one. They are written by hand in
 * DER because Node.js can read certificates but cannot create them. None of them has any legal
 * value: no real system trusts the authority that signs them.
 */
import {
  createCipheriv,
  createHash,
  createHmac,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto'
import { completeCnpj } from './ids.ts'

const length = (size: number): Buffer => {
  if (size < 128) return Buffer.from([size])
  const bytes: number[] = []
  for (let rest = size; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const der = (kind: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([kind]), length(body.length), body])
}
const sequence = (...parts: Buffer[]) => der(0x30, ...parts)
const set = (...parts: Buffer[]) => der(0x31, ...parts)
const integer = (value: number | Buffer) => {
  const bytes = typeof value === 'number' ? Buffer.from([value >> 8, value & 255]) : value
  let from = 0
  while (from < bytes.length - 1 && bytes[from] === 0) from++
  const short = bytes.subarray(from)
  return der(0x02, ...(short[0]! & 0x80 ? [Buffer.from([0])] : []), short)
}
const octets = (body: Buffer) => der(0x04, body)
const utf8 = (text: string) => der(0x0c, Buffer.from(text))
const NULL = der(0x05)
const TRUE = der(0x01, Buffer.from([255]))
const bits = (body: Buffer, unused = 0) => der(0x03, Buffer.from([unused]), body)
/** Context-specific tag that wraps other values. */
const wrap = (number: number, ...parts: Buffer[]) => der(0xa0 | number, ...parts)
const oid = (dotted: string) => {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number)
  const bytes = [first * 40 + second].flatMap(base128).concat(rest.flatMap(base128))
  return der(0x06, Buffer.from(bytes))
}
function base128(value: number): number[] {
  const bytes = [value & 127]
  for (let rest = value >> 7; rest > 0; rest >>= 7) bytes.unshift((rest & 127) | 128)
  return bytes
}
const time = (date: Date) =>
  der(0x17, Buffer.from(date.toISOString().replace(/^..|[-:T]|\.\d+/g, '')))

const SHA256_RSA = sequence(oid('1.2.840.113549.1.1.11'), NULL)

const name = (common: string) =>
  sequence(
    ...(
      [
        ['2.5.4.6', der(0x13, Buffer.from('BR'))],
        ['2.5.4.10', utf8('notinha - TESTE SEM VALIDADE')],
        ['2.5.4.3', utf8(common)],
      ] as const
    ).map(([type, value]) => set(sequence(oid(type), value))),
  )

const extension = (type: string, critical: boolean, value: Buffer) =>
  sequence(oid(type), ...(critical ? [TRUE] : []), octets(value))

const pem = (label: string, body: Buffer) =>
  `-----BEGIN ${label}-----\n${body.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`

export interface TestCertificate {
  /** PEM. */
  certificate: string
  /** PEM, PKCS#8. */
  key: string
}

interface Issued extends TestCertificate {
  der: Buffer
  privateKey: KeyObject
  keyId: Buffer
}

interface Request {
  common: string
  use: 'authority' | 'server' | 'client'
  /** Contents of the subject alternative name. */
  names?: Buffer
  issuer?: { common: string; privateKey: KeyObject; keyId: Buffer }
}

const YEAR = 365 * 24 * 3_600_000

function issue({ common, use, names, issuer }: Request): Issued {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const keyId = createHash('sha1')
    .update(publicKey.export({ type: 'pkcs1', format: 'der' }))
    .digest()
  const now = Date.now()
  const authority = use === 'authority'
  // Key usage bits: certificate signing for the authority, signature and encipherment for others.
  const usage = authority ? bits(Buffer.from([0x06]), 1) : bits(Buffer.from([0xe0]), 5)
  const extensions = [
    extension('2.5.29.19', true, authority ? sequence(TRUE) : sequence()),
    extension('2.5.29.15', true, usage),
    extension('2.5.29.14', false, octets(keyId)),
  ]
  // Every test authority has the same name. Without this, OpenSSL may pick the wrong one.
  if (issuer) extensions.push(extension('2.5.29.35', false, sequence(der(0x80, issuer.keyId))))
  if (!authority) {
    const purpose = use === 'server' ? '1.3.6.1.5.5.7.3.1' : '1.3.6.1.5.5.7.3.2'
    extensions.push(extension('2.5.29.37', false, sequence(oid(purpose))))
  }
  if (names) extensions.push(extension('2.5.29.17', false, names))
  const body = sequence(
    wrap(0, integer(2)),
    integer(Buffer.concat([Buffer.from([1]), randomBytes(15)])),
    SHA256_RSA,
    name(issuer?.common ?? common),
    sequence(time(new Date(now - 24 * 3_600_000)), time(new Date(now + YEAR))),
    name(common),
    publicKey.export({ type: 'spki', format: 'der' }),
    wrap(3, sequence(...extensions)),
  )
  const signature = createSign('sha256')
    .update(body)
    .sign(issuer?.privateKey ?? privateKey)
  const encoded = sequence(body, SHA256_RSA, bits(signature))
  return {
    certificate: pem('CERTIFICATE', encoded),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    der: encoded,
    privateKey,
    keyId,
  }
}

export interface TestKit {
  /** The authority that signs the other two. Its private key is thrown away. */
  authority: string
  server: TestCertificate
  /** The certificate of the made-up company. */
  company: TestCertificate & { pfx: Buffer }
}

/** A made-up company, used when no CNPJ is given. */
export const TEST_CNPJ = completeCnpj('112223330001')
export const TEST_PASSWORD = 'notinha'

export function createTestKit(cnpj: string = TEST_CNPJ): TestKit {
  const common = 'AC da notinha - TESTE SEM VALIDADE'
  const authority = issue({ common, use: 'authority' })
  const issuer = { common, privateKey: authority.privateKey, keyId: authority.keyId }
  const server = issue({
    common: 'localhost',
    use: 'server',
    issuer,
    names: sequence(
      der(0x82, Buffer.from('localhost')),
      der(0x87, Buffer.from([127, 0, 0, 1])),
      der(0x87, Buffer.concat([Buffer.alloc(15), Buffer.from([1])])),
    ),
  })
  const company = issue({
    common: `EMPRESA DE TESTE SEM VALIDADE:${cnpj}`,
    use: 'client',
    issuer,
    // Where ICP-Brasil certificates keep the CNPJ of the company.
    names: sequence(wrap(0, oid('2.16.76.1.3.3'), wrap(0, octets(Buffer.from(cnpj))))),
  })
  const pair = ({ certificate, key }: Issued): TestCertificate => ({ certificate, key })
  return {
    authority: authority.certificate,
    server: pair(server),
    company: { ...pair(company), pfx: createPfx(company, authority.der, TEST_PASSWORD) },
  }
}

/**
 * A PKCS#12 file with 3DES and SHA-1. They are old on purpose: every library and system in use
 * opens it, and there is nothing to protect in a test certificate with a public password.
 */
function createPfx(company: Issued, authority: Buffer, password: string): Buffer {
  const DATA = oid('1.2.840.113549.1.7.1')
  const localKey = set(octets(createHash('sha1').update(company.der).digest()))
  const attributes = set(sequence(oid('1.2.840.113549.1.9.21'), localKey))
  const certificateBag = (body: Buffer, ...rest: Buffer[]) =>
    sequence(
      oid('1.2.840.113549.1.12.10.1.3'),
      wrap(0, sequence(oid('1.2.840.113549.1.9.22.1'), wrap(0, octets(body)))),
      ...rest,
    )
  const encrypt = (body: Buffer) => {
    const salt = randomBytes(8)
    const cipher = createCipheriv(
      'des-ede3-cbc',
      derive(password, salt, 1, 24),
      derive(password, salt, 2, 8),
    )
    const algorithm = sequence(
      oid('1.2.840.113549.1.12.1.3'),
      sequence(octets(salt), integer(ROUNDS)),
    )
    return { algorithm, data: Buffer.concat([cipher.update(body), cipher.final()]) }
  }
  const certificates = encrypt(
    sequence(certificateBag(company.der, attributes), certificateBag(authority)),
  )
  const key = encrypt(company.privateKey.export({ type: 'pkcs8', format: 'der' }))
  const keyBag = sequence(
    oid('1.2.840.113549.1.12.10.1.2'),
    wrap(0, sequence(key.algorithm, octets(key.data))),
    attributes,
  )
  const contents = sequence(
    sequence(
      oid('1.2.840.113549.1.7.6'),
      wrap(
        0,
        sequence(integer(0), sequence(DATA, certificates.algorithm, der(0x80, certificates.data))),
      ),
    ),
    sequence(DATA, wrap(0, octets(sequence(keyBag)))),
  )
  const salt = randomBytes(8)
  const mac = createHmac('sha1', derive(password, salt, 3, 20))
    .update(contents)
    .digest()
  return sequence(
    integer(3),
    sequence(DATA, wrap(0, octets(contents))),
    sequence(
      sequence(sequence(oid('1.3.14.3.2.26'), NULL), octets(mac)),
      octets(salt),
      integer(ROUNDS),
    ),
  )
}

const ROUNDS = 2048

/** The key derivation of PKCS#12 (RFC 7292, appendix B.2) with SHA-1. */
function derive(password: string, salt: Buffer, purpose: number, size: number): Buffer {
  const BLOCK = 64
  const secret = Buffer.from(`${password}\0`, 'utf16le').swap16()
  const fill = (source: Buffer) => Buffer.alloc(BLOCK * Math.ceil(source.length / BLOCK), source)
  const state = Buffer.concat([fill(salt), fill(secret)])
  const chunks: Buffer[] = []
  for (let have = 0; have < size; have += 20) {
    let hash = createHash('sha1').update(Buffer.alloc(BLOCK, purpose)).update(state).digest()
    for (let round = 1; round < ROUNDS; round++) hash = createHash('sha1').update(hash).digest()
    chunks.push(hash)
    const addend = Buffer.alloc(BLOCK, hash)
    for (let block = 0; block < state.length; block += BLOCK) {
      let carry = 1
      for (let index = BLOCK - 1; index >= 0; index--) {
        const sum = state[block + index]! + addend[index]! + carry
        state[block + index] = sum & 255
        carry = sum >> 8
      }
    }
  }
  return Buffer.concat(chunks).subarray(0, size)
}
