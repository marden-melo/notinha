/**
 * A small and strict XML reader, enough for a DPS. It has no DOCTYPE and no custom entities, so a
 * document can neither read files nor blow up in memory. It also writes the canonical form (C14N)
 * that signatures are made of.
 */
export interface XmlAttribute {
  prefix: string
  local: string
  ns: string
  value: string
}

export interface XmlElement {
  prefix: string
  local: string
  ns: string
  attributes: XmlAttribute[]
  /** Namespaces declared on this very element, by prefix ('' is the default one). */
  declared: Map<string, string>
  children: (XmlElement | string)[]
  parent: XmlElement | null
  /** Where the element is in the source text, to copy it without touching its signature. */
  start: number
  end: number
}

export class XmlError extends Error {}

const MAX_DEPTH = 60
const MAX_ELEMENTS = 100_000
const NAME =
  /[A-Za-z_\u00C0-\uFFFD][\w.\-\u00B7-\uFFFD]*(?::[A-Za-z_\u00C0-\uFFFD][\w.\-\u00B7-\uFFFD]*)?/y
const SPACE = /[ \t\r\n]*/y
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const XML_NS = 'http://www.w3.org/XML/1998/namespace'

export function parseXml(source: string): XmlElement {
  let at = source.startsWith('\uFEFF') ? 1 : 0
  let count = 0

  const fail = (message: string): never => {
    const line = source.slice(0, at).split('\n').length
    throw new XmlError(`${message} (linha ${line})`)
  }
  const match = (pattern: RegExp): string => {
    pattern.lastIndex = at
    const [text = ''] = pattern.exec(source) ?? []
    at += text.length
    return text
  }
  const until = (end: string, what: string): string => {
    const to = source.indexOf(end, at)
    if (to < 0) return fail(`${what} sem fim`)
    const text = source.slice(at, to)
    at = to + end.length
    return text
  }
  const decode = (text: string): string =>
    text.replace(/&([^;&\s]*);?/g, (whole: string, name: string) => {
      if (!whole.endsWith(';')) return fail('"&" solto: escreva &amp;')
      const known = Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : undefined
      if (known) return known
      const [, hex, decimal] = /^#(?:x([\da-fA-F]{1,6})|(\d{1,7}))$/.exec(name) ?? []
      const code = hex ? parseInt(hex, 16) : decimal ? Number(decimal) : NaN
      if (!isXmlCharacter(code)) return fail(`Entidade não aceita: &${name.slice(0, 20)};`)
      return String.fromCodePoint(code)
    })

  /** Comments and spaces around the root element. */
  const skipOutside = () => {
    for (;;) {
      match(SPACE)
      if (!source.startsWith('<!--', at)) return
      at += 4
      until('-->', 'Comentário')
    }
  }

  const readElement = (parent: XmlElement | null, depth: number): XmlElement => {
    if (depth > MAX_DEPTH) return fail('Grupos demais, um dentro do outro')
    if (++count > MAX_ELEMENTS) return fail('Campos demais')
    const start = at
    at++
    const name = match(NAME)
    if (!name) return fail('Nome de campo inválido')
    const raw: [name: string, value: string][] = []
    const declared = new Map<string, string>()
    let empty = false
    for (;;) {
      const spaced = match(SPACE)
      if (source.startsWith('/>', at)) {
        at += 2
        empty = true
        break
      }
      if (source[at] === '>') {
        at++
        break
      }
      const attribute = spaced ? match(NAME) : ''
      if (!attribute) return fail(`<${name}> mal escrito`)
      match(SPACE)
      if (source[at] !== '=') return fail(`Atributo ${attribute} sem valor`)
      at++
      match(SPACE)
      const quote = source[at]
      if (quote !== '"' && quote !== "'") return fail(`Atributo ${attribute} sem aspas`)
      at++
      const text = until(quote, `Atributo ${attribute}`)
      if (text.includes('<')) return fail(`"<" dentro do atributo ${attribute}`)
      const value = decode(text.replace(/\r\n|[\t\r\n]/g, ' '))
      const namespace = attribute === 'xmlns' ? '' : /^xmlns:(.+)/.exec(attribute)?.[1]
      if (namespace === undefined) raw.push([attribute, value])
      else if (declared.has(namespace)) return fail(`Atributo ${attribute} repetido`)
      else declared.set(namespace, value)
    }
    const [prefix, local] = split(name)
    const element: XmlElement = {
      prefix,
      local,
      ns: '',
      attributes: [],
      declared,
      children: [],
      parent,
      start,
      end: at,
    }
    const resolve = (used: string) =>
      lookup(element, used) ?? fail(`Prefixo "${used}" sem endereço (xmlns:${used})`)
    element.ns = prefix ? resolve(prefix) : (lookup(element, '') ?? '')
    for (const [full, value] of raw) {
      const [attributePrefix, attributeLocal] = split(full)
      const ns = attributePrefix ? resolve(attributePrefix) : ''
      if (element.attributes.some((other) => other.local === attributeLocal && other.ns === ns)) {
        return fail(`Atributo ${full} repetido`)
      }
      element.attributes.push({ prefix: attributePrefix, local: attributeLocal, ns, value })
    }
    if (empty) return element

    for (;;) {
      const next = source.indexOf('<', at)
      if (next < 0) return fail(`<${name}> não foi fechado`)
      if (next > at) {
        const text = source.slice(at, next)
        if (text.includes(']]>')) return fail('"]]>" solto no texto')
        addText(element, decode(text.replace(/\r\n?/g, '\n')))
        at = next
      }
      if (source.startsWith('</', at)) {
        at += 2
        const closed = match(NAME)
        match(SPACE)
        if (closed !== name || source[at] !== '>') return fail(`<${name}> não foi fechado`)
        at++
        element.end = at
        return element
      }
      if (source.startsWith('<!--', at)) {
        at += 4
        until('-->', 'Comentário')
      } else if (source.startsWith('<![CDATA[', at)) {
        at += 9
        addText(element, until(']]>', 'CDATA').replace(/\r\n?/g, '\n'))
      } else if (source.startsWith('<!', at) || source.startsWith('<?', at)) {
        return fail('Instrução não aceita dentro do XML')
      } else {
        element.children.push(readElement(element, depth + 1))
      }
    }
  }

  for (let index = 0; index < source.length; index++) {
    const code = source.codePointAt(index)!
    if (!isXmlCharacter(code)) {
      at = index
      return fail('Caractere inválido')
    }
    if (code > 0xffff) index++
  }
  if (source.startsWith('<?xml', at)) {
    at += 5
    until('?>', 'Cabeçalho')
  }
  skipOutside()
  if (/^<!DOCTYPE/i.test(source.slice(at, at + 9))) return fail('DOCTYPE não é aceito')
  if (source[at] !== '<') return fail(source.trim() ? 'Não começa com um XML' : 'XML vazio')
  const root = readElement(null, 0)
  skipOutside()
  if (at < source.length) return fail('Há conteúdo depois do fim do XML')
  return root
}

function isXmlCharacter(code: number): boolean {
  return (
    code === 9 ||
    code === 10 ||
    code === 13 ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  )
}

function split(name: string): [prefix: string, local: string] {
  const colon = name.indexOf(':')
  return colon < 0 ? ['', name] : [name.slice(0, colon), name.slice(colon + 1)]
}

function addText(element: XmlElement, text: string): void {
  const last = element.children.length - 1
  if (typeof element.children[last] === 'string') element.children[last] += text
  else element.children.push(text)
}

function lookup(element: XmlElement | null, prefix: string): string | undefined {
  if (prefix === 'xml') return XML_NS
  for (let node = element; node; node = node.parent) {
    const found = node.declared.get(prefix)
    if (found !== undefined) return found
  }
  return undefined
}

export function elements(parent: XmlElement | undefined): XmlElement[] {
  return (parent?.children ?? []).filter((child) => typeof child !== 'string')
}

/** Follows a path such as `serv/cServ/cTribNac`. */
export function find(from: XmlElement | undefined, path: string): XmlElement | undefined {
  let node = from
  for (const name of path.split('/')) node = elements(node).find(({ local }) => local === name)
  return node
}

export function textOf(element: XmlElement | undefined): string {
  return (element?.children ?? []).filter((child) => typeof child === 'string').join('')
}

/** The text at a path, or '' when it is not there. */
export const read = (from: XmlElement | undefined, path: string) => textOf(find(from, path))

export function attribute(element: XmlElement | undefined, name: string): string | undefined {
  return element?.attributes.find(({ local, prefix }) => local === name && !prefix)?.value
}

export function* walk(element: XmlElement): Generator<XmlElement> {
  yield element
  for (const child of elements(element)) yield* walk(child)
}

export interface CanonicalOptions {
  exclusive?: boolean
  /** Prefixes the exclusive form must treat as the inclusive one does. */
  inclusivePrefixes?: string[]
  /** Leaves this element out, as the "enveloped signature" transform asks. */
  without?: XmlElement
}

/** Canonical XML 1.0 without comments (this reader drops them), inclusive or exclusive. */
export function canonical(element: XmlElement, options: CanonicalOptions = {}): string {
  const { exclusive = false, inclusivePrefixes = [], without } = options
  const write = (node: XmlElement, rendered: Map<string, string>, apex: boolean): string => {
    if (node === without) return ''
    const wanted = new Set<string>()
    if (exclusive) {
      wanted.add(node.prefix)
      for (const { prefix } of node.attributes) if (prefix) wanted.add(prefix)
      for (const prefix of inclusivePrefixes) wanted.add(prefix === '#default' ? '' : prefix)
    } else {
      // The first element inherits what its ancestors declared.
      for (let from: XmlElement | null = node; from; from = apex ? from.parent : null) {
        for (const prefix of from.declared.keys()) wanted.add(prefix)
      }
    }
    const scope = new Map(rendered)
    let head = ''
    for (const prefix of [...wanted].sort()) {
      const uri = lookup(node, prefix)
      if (prefix === 'xml' || uri === undefined || (rendered.get(prefix) ?? '') === uri) continue
      scope.set(prefix, uri)
      head += ` ${prefix ? `xmlns:${prefix}` : 'xmlns'}="${escapeAttribute(uri)}"`
    }
    const sorted = node.attributes.toSorted(
      (a, b) => compare(a.ns, b.ns) || compare(a.local, b.local),
    )
    for (const { prefix, local, value } of sorted) {
      head += ` ${prefix ? `${prefix}:` : ''}${local}="${escapeAttribute(value)}"`
    }
    const name = node.prefix ? `${node.prefix}:${node.local}` : node.local
    const body = node.children
      .map((child) => (typeof child === 'string' ? escapeText(child) : write(child, scope, false)))
      .join('')
    return `<${name}${head}>${body}</${name}>`
  }
  return write(element, new Map(), true)
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function escapeText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#xD;')
}

function escapeAttribute(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\t', '&#x9;')
    .replaceAll('\n', '&#xA;')
    .replaceAll('\r', '&#xD;')
}

/** Writes `<name>value</name>`, or nothing when there is no value. */
export function tag(name: string, value: string | number | undefined): string {
  return value === undefined || value === ''
    ? ''
    : `<${name}>${escapeText(String(value))}</${name}>`
}

/** Writes a group from parts that are already XML, or nothing when all of them are empty. */
export function group(name: string, ...parts: string[]): string {
  const body = parts.join('')
  return body && `<${name}>${body}</${name}>`
}
