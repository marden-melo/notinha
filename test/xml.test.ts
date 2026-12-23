import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDps, createTestKit } from '../src/index.ts'
import { checkSignature, signXml } from '../src/signature.ts'
import { canonical, find, parseXml, read, XmlError } from '../src/xml.ts'

test('reads elements, attributes, entities and CDATA', () => {
  const root = parseXml(
    '<?xml version="1.0"?><!-- x --><a b="1 &amp; 2"><c>&#65;&lt;<![CDATA[<&]]></c></a>',
  )
  assert.equal(root.local, 'a')
  assert.equal(read(root, 'c'), 'A<<&')
})

test('refuses what could read files, grow without limit or is broken', () => {
  const cases = [
    '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
    '<!DOCTYPE a [<!ENTITY x "y"><!ENTITY z "&x;&x;&x;">]><a>&z;</a>',
    '<a>&unknown;</a>',
    '<a><b></a></b>',
    '<a b="1" b="2"/>',
    '<a/><b/>',
    '<a>',
    '<a b="<"/>',
    '<x:a/>',
    '',
    'texto',
    '<a>'.repeat(100) + '</a>'.repeat(100),
  ]
  for (const source of cases) assert.throws(() => parseXml(source), XmlError, source.slice(0, 60))
})

test('writes the canonical form', () => {
  const same: [string, string][] = [
    // Attributes in order, double quotes, empty elements opened, comments out.
    [`<a z='1' b="2"><c/><!-- x --></a>`, '<a b="2" z="1"><c></c></a>'],
    ['<a>&#13;&gt;"</a>', '<a>&#xD;&gt;"</a>'],
    [`<a b='"&#9;&#10;&gt;'/>`, '<a b="&quot;&#x9;&#xA;>"></a>'],
    ['<a>\r\n</a>', '<a>\n</a>'],
    ['<a><![CDATA[<b>]]></a>', '<a>&lt;b&gt;</a>'],
    ['<a xmlns="u"><b xmlns="u"/></a>', '<a xmlns="u"><b></b></a>'],
  ]
  for (const [source, expected] of same) assert.equal(canonical(parseXml(source)), expected)
})

test('a part of the document carries the namespaces above it', () => {
  const root = parseXml('<a xmlns="u" xmlns:p="v"><b>1</b></a>')
  const inner = find(root, 'b')!
  assert.equal(canonical(inner), '<b xmlns="u" xmlns:p="v">1</b>')
  assert.equal(canonical(inner, { exclusive: true }), '<b xmlns="u">1</b>')
})

const verify = (xml: string) => {
  const root = parseXml(xml)
  return checkSignature(root, find(root, 'infDPS')!)
}

test('accepts its own signature and notices any change after it', () => {
  const xml = createDps()
  assert.equal(verify(xml).problem, undefined)
  assert.equal(verify(xml.replace('150.00', '151.00')).problem, 'invalid')
  assert.equal(verify(xml.replace('<xDescServ>', '<xDescServ> ')).problem, 'invalid')
  assert.equal(verify(xml.replace(/<Signature[\s\S]*<\/Signature>/, '')).problem, 'missing')
})

test('refuses a signature made with another key or that covers something else', () => {
  const [mine, other] = [createTestKit().company, createTestKit().company]
  const xml = createDps({ signer: { ...mine, key: other.key } })
  assert.equal(verify(xml).problem, 'invalid')
  assert.equal(verify(createDps().replace(/URI="#[^"]+"/, 'URI="#outro"')).problem, 'invalid')
})

test('signs a document with extra spaces and line breaks', () => {
  const { company } = createTestKit()
  const xml = '<DPS xmlns="u">\r\n  <infDPS Id="x">\r\n <a>é &amp; ç</a></infDPS>\r\n</DPS>'
  assert.equal(verify(signXml(xml, company)).problem, undefined)
})
