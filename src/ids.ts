import { randomInt } from 'node:crypto'

/**
 * Modulo 11 with weights from 2 to 9, right to left. A letter counts as its ASCII code minus 48,
 * the rule Receita Federal set for the CNPJ with letters. Digits keep their own value.
 */
function checkDigit(text: string, highest = 9): number {
  let weight = 2
  let sum = 0
  for (const letter of [...text].reverse()) {
    sum += (letter.charCodeAt(0) - 48) * weight
    weight = weight === highest ? 2 : weight + 1
  }
  const rest = sum % 11
  return rest < 2 ? 0 : 11 - rest
}

export function isCnpj(text: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(text) || /^(.)\1*$/.test(text)) return false
  return text === completeCnpj(text.slice(0, 12))
}

/** Adds the two check digits to the first 12 characters of a CNPJ. */
export function completeCnpj(base: string): string {
  const first = base + checkDigit(base)
  return first + checkDigit(first)
}

export function isCpf(text: string): boolean {
  if (!/^\d{11}$/.test(text) || /^(.)\1*$/.test(text)) return false
  const first = text.slice(0, 9) + checkDigit(text.slice(0, 9), 10)
  return text === first + checkDigit(first, 11)
}

export interface Issuer {
  city: string
  /** CNPJ or CPF. */
  document: string
}

const subscription = (document: string) =>
  (document.length === 11 ? '1' : '2') + document.padStart(14, '0')

export function dpsId({ city, document }: Issuer, series: string, number: string): string {
  return `DPS${city}${subscription(document)}${series.padStart(5, '0')}${number.padStart(15, '0')}`
}

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const random = (alphabet: string, length: number) =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('')

export interface KeyParts extends Issuer {
  number: number
  issuedAt: Date
  series: string
  layout: string
}

/**
 * The 50 characters of the access key. Since layout 1.02 (NT 009) the last part carries the DPS
 * series and four letters or digits, where 1.01 had nine random digits.
 */
export function accessKey({ number, issuedAt, series, layout, ...issuer }: KeyParts): string {
  const month = isoInBrazil(issuedAt).slice(2, 7).replace('-', '')
  const tail =
    layout === '1.02' ? series.padStart(5, '0') + random(LETTERS, 4) : random('0123456789', 9)
  const body =
    `${issuer.city}2${subscription(issuer.document)}` + String(number).padStart(13, '0') + month
  return body + tail + checkDigit(body + tail)
}

export const KEY = /^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/

export function isAccessKey(key: string): boolean {
  return KEY.test(key) && checkDigit(key.slice(0, 49)) === Number(key[49])
}

/** The city, kind of document and document that open both an access key and a DPS id. */
export const issuerInKey = (key: string) => key.slice(0, 7) + key.slice(8, 23)
export const issuerInDps = (id: string) => id.slice(3, 25)

/** Date and time as the invoices write it, in the Brasília time zone. */
export function isoInBrazil(date: Date): string {
  return new Date(date.getTime() - 3 * 3_600_000).toISOString().slice(0, 19) + '-03:00'
}
