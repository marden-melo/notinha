import { constants, createHash, createSign, createVerify, X509Certificate } from 'node:crypto'
import {
  attribute,
  canonical,
  elements,
  find,
  parseXml,
  read,
  type CanonicalOptions,
  type XmlElement,
} from './xml.ts'

export const DSIG = 'http://www.w3.org/2000/09/xmldsig#'
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
const C14N_11 = 'http://www.w3.org/2006/12/xml-c14n11'
const EXCLUSIVE = 'http://www.w3.org/2001/10/xml-exc-c14n#'
const ENVELOPED = `${DSIG}enveloped-signature`

const DIGESTS: Record<string, string> = {
  [`${DSIG}sha1`]: 'sha1',
  'http://www.w3.org/2001/04/xmlenc#sha256': 'sha256',
  'http://www.w3.org/2001/04/xmldsig-more#sha384': 'sha384',
  'http://www.w3.org/2001/04/xmlenc#sha512': 'sha512',
}
const SIGNATURES: Record<string, string> = {
  [`${DSIG}rsa-sha1`]: 'sha1',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256': 'sha256',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha384': 'sha384',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512': 'sha512',
}

export type SignatureProblem = 'missing' | 'invalid' | 'certificate'

export interface SignatureResult {
  problem?: SignatureProblem
  /** What is wrong and how to fix it, in plain Portuguese. */
  detail: string
  notices: string[]
  /** The CNPJ or CPF written in the certificate, when it is where ICP-Brasil puts it. */
  owner?: string
}

/** Checks that `signed` was not changed since it was signed and that the certificate is in date. */
export function checkSignature(root: XmlElement, signed: XmlElement): SignatureResult {
  const notices: string[] = []
  const wrong = (problem: SignatureProblem, detail: string) => ({ problem, detail, notices })
  const found = elements(root).filter(({ local, ns }) => local === 'Signature' && ns === DSIG)
  const [signature] = found
  if (!signature) {
    return wrong(
      'missing',
      `Falta a <Signature> depois de </${signed.local}>. Assine o XML com o certificado da empresa antes de enviar.`,
    )
  }
  if (found.length > 1) return wrong('invalid', 'Há mais de uma <Signature>. Deixe só uma.')

  const info = find(signature, 'SignedInfo')
  const references = elements(info).filter(({ local }) => local === 'Reference')
  const [reference] = references
  if (!info || !reference || references.length > 1) {
    return wrong('invalid', 'A <SignedInfo> precisa ter uma única <Reference>.')
  }
  const uri = attribute(reference, 'URI')
  const id = attribute(signed, 'Id')
  if (uri !== `#${id}` && uri !== '') {
    return wrong(
      'invalid',
      `A assinatura aponta para "${uri ?? ''}", mas deveria apontar para "#${id ?? ''}", o Id de <${signed.local}>.`,
    )
  }
  if (uri === '') {
    notices.push(
      `A assinatura cobre o arquivo inteiro (URI vazio). O usual é apontar para "#${id ?? ''}".`,
    )
  }

  let options: CanonicalOptions = {}
  for (const transform of elements(find(reference, 'Transforms'))) {
    const algorithm = attribute(transform, 'Algorithm') ?? ''
    if (algorithm === ENVELOPED) options.without = signature
    else {
      const chosen = canonicalizer(transform, algorithm)
      if (!chosen) return wrong('invalid', `Não conheço a transformação "${algorithm}".`)
      options = { ...options, ...chosen }
    }
  }
  const digest = DIGESTS[attribute(find(reference, 'DigestMethod'), 'Algorithm') ?? '']
  const method = attribute(find(info, 'SignatureMethod'), 'Algorithm') ?? ''
  const hash = SIGNATURES[method]
  const infoMethod = find(info, 'CanonicalizationMethod')
  const infoOptions = infoMethod && canonicalizer(infoMethod, attribute(infoMethod, 'Algorithm'))
  if (!digest || !hash || !infoOptions) {
    return wrong('invalid', 'A assinatura usa um algoritmo que não conheço. Use RSA com SHA-256.')
  }

  const target = uri === '' ? root : signed
  const actual = createHash(digest).update(canonical(target, options)).digest('base64')
  if (actual !== compact(read(reference, 'DigestValue'))) {
    return wrong(
      'invalid',
      `O conteúdo de <${signed.local}> não é o mesmo que foi assinado. Assine por último e não mude mais nada: nem espaços, nem quebras de linha, nem acentos.`,
    )
  }

  let certificate: X509Certificate
  try {
    const encoded = compact(read(signature, 'KeyInfo/X509Data/X509Certificate'))
    certificate = new X509Certificate(Buffer.from(encoded, 'base64'))
  } catch {
    return wrong(
      'invalid',
      'Falta o certificado em <KeyInfo><X509Data><X509Certificate>, ou ele não pôde ser lido.',
    )
  }
  const value = Buffer.from(compact(read(signature, 'SignatureValue')), 'base64')
  const verifier = createVerify(hash).update(canonical(info, infoOptions))
  let valid = false
  try {
    valid = verifier.verify(
      { key: certificate.publicKey, padding: constants.RSA_PKCS1_PADDING },
      value,
    )
  } catch {
    // Not an RSA key: the signature is as good as wrong.
  }
  if (!valid) {
    return wrong(
      'invalid',
      'A <SignatureValue> não confere com o certificado enviado. Confira se a chave privada é a do mesmo certificado.',
    )
  }

  const now = Date.now()
  if (now < Date.parse(certificate.validFrom) || now > Date.parse(certificate.validTo)) {
    return wrong('certificate', 'O certificado que assinou está fora da validade.')
  }
  const owner = /CN=[^\n]*:([0-9A-Z]{14}|\d{11})(?:\n|$)/.exec(certificate.subject)?.[1]
  return { detail: '', notices, ...(owner && { owner }) }
}

const compact = (text: string) => text.replace(/\s+/g, '')

function canonicalizer(element: XmlElement, algorithm = ''): CanonicalOptions | undefined {
  const name = algorithm.replace(/#?WithComments$/, '')
  if (name === C14N || name === C14N_11) return { exclusive: false }
  if (name !== EXCLUSIVE && `${name}#` !== EXCLUSIVE) return undefined
  const list = attribute(find(element, 'InclusiveNamespaces'), 'PrefixList')
  return { exclusive: true, inclusivePrefixes: list?.split(/\s+/).filter(Boolean) ?? [] }
}

export interface Signer {
  /** PEM. */
  key: string
  /** PEM. */
  certificate: string
}

/** Signs the first child of the root and puts the signature right after it. */
export function signXml(xml: string, { key, certificate }: Signer): string {
  const root = parseXml(xml)
  const [signed] = elements(root)
  if (!signed) throw new Error('Não há o que assinar.')
  const digest = createHash('sha256').update(canonical(signed)).digest('base64')
  const algorithm = (name: string, uri: string) => `<${name} Algorithm="${uri}"></${name}>`
  const info =
    `<SignedInfo xmlns="${DSIG}">` +
    algorithm('CanonicalizationMethod', C14N) +
    algorithm('SignatureMethod', 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256') +
    `<Reference URI="#${attribute(signed, 'Id') ?? ''}">` +
    `<Transforms>${algorithm('Transform', ENVELOPED)}${algorithm('Transform', C14N)}</Transforms>` +
    algorithm('DigestMethod', 'http://www.w3.org/2001/04/xmlenc#sha256') +
    `<DigestValue>${digest}</DigestValue></Reference></SignedInfo>`
  const value = createSign('sha256').update(info).sign(key, 'base64')
  const encoded = new X509Certificate(certificate).raw.toString('base64')
  const signature =
    `<Signature xmlns="${DSIG}">${info.replace(` xmlns="${DSIG}"`, '')}` +
    `<SignatureValue>${value}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${encoded}</X509Certificate></X509Data></KeyInfo>` +
    '</Signature>'
  return xml.slice(0, signed.end) + signature + xml.slice(signed.end)
}
