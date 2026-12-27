/**
 * The business rules this simulator checks. Every code and message is copied from the rule sheets
 * of Anexos I and II (layout 1.02, version of 10/12/2026). `why` is ours: it says what is wrong in
 * this very document and how to fix it.
 */
import { SERVICE_CODES, TAXED_AT_CUSTOMER } from './services.ts'
import type { Layout } from './layout.ts'
import { dpsId, isAccessKey, isCnpj, isCpf, issuerInDps, issuerInKey, type Issuer } from './ids.ts'
import { attribute, find, read, type XmlElement } from './xml.ts'

export interface Rejection {
  /** Missing when no official document gives a code for the situation. */
  code?: string
  /** The official message. */
  message: string
  /** What is wrong and how to fix it. */
  why: string
}

export const MESSAGES = {
  E0004:
    'Conteúdo do identificador informado na DPS difere da concatenação dos campos correspondentes.',
  E0006:
    'Ambiente informado diverge do ambiente de recebimento para o qual o emitente enviou a DPS.',
  E0008:
    'A data e hora de emissão da DPS deve ser anterior ou igual à data do seu processamento (dhProc) pelo Sistema Nacional NFS-e.',
  E0010:
    'A série informada na DPS não pertence à faixa definida para o tipo de emissor utilizado para a sua emissão.',
  E0014:
    'Conjunto de Série, Número, Código do Município Emissor e CNPJ/CPF informado nesta DPS já existe em uma NFS-e gerada a partir de uma DPS enviada anteriormente.',
  E0015:
    'A data de competência informada na DPS não pode ser posterior à data de emissão (dhEmi) da DPS.',
  E0029: 'O motivo da emissão não pode ser preenchido se o emitente for o prestador de serviço.',
  E0031:
    'Se o emitente for o o tomador/adquirente ou intermediário de serviço (tpEmit = 2 ou 3, respectivamente), então este campo deve ser preenchido obrigatoriamente somente pelo valor 1 - Importação de Serviço.',
  E0034: 'Não é permitido informar nehuma chave de acesso de NFSe.',
  E0042: 'Chave de NFS-e a ser substituída é inválida.',
  E0044:
    'NFS-e não existe na base de dados do autorizador de NFS-e nacional. Informe uma chave de NFS-e existente.',
  E0046:
    'Uma NFS-e cancelada não pode ser substituída. Informe uma chave de NFS-e não cancelada anteriormente.',
  E0078: 'Quando o campo cMotivo = 99, o campo xMotivo deve informado obrigatoriamente.',
  E0080: 'CNPJ do prestador informado na DPS é inválido.',
  E0096: 'CPF do prestador informado na DPS é inválido.',
  E0112: 'O prestador de serviço, quando emitente da DPS, não pode ser identificado pelo NIF.',
  E0114:
    'O prestador de serviço, quando emitente da DPS, somente pode ser identificado pelo CNPJ ou CPF.',
  E0115:
    'Valor 0 para o motivo da não informação do NIF do prestador não é permitido na Sefin do Sistema Nacional NFS-e.',
  E0128:
    'O endereço do prestador do serviço não deve ser informado na DPS quando o próprio prestador for o emitente da DPS.',
  E0129:
    'O endereço do prestador deve ser informado na DPS quando o prestador não for o emitente da DPS.',
  E0162:
    'Não é permitido ao não optante do Simples Nacional e o MEI preencherem o campo de indicação do regime de apuração dos tributos apurados.',
  E0166:
    'É obrigatorio o preenchimento do campo de regime de apuração dos tributos do SN para o optante do Simples Nacional ME/EPP.',
  E0188: 'CNPJ do tomador informado na DPS é inválido.',
  E0206: 'CPF do tomador informado na DPS é inválido.',
  E0233:
    'O nome/razão social deve ser preenchido obrigatoriamente quando o CNPJ, CPF ou NIF do tomador/adquirente for preenchido, exceto se o emitente for o próprio tomador/adquirente.',
  E0236:
    'O endereço nacional do tomador do serviço não deve ser informado na DPS quando o próprio tomador do serviço for o emitente da DPS.',
  E0241:
    'O tomador/adquirente de serviço deve ser obrigatoriamente identificado e seu endereço nacional informado, se houver retenção do ISSQN ou se o município de incidência do ISSQN ocorrer no município do endereço do tomador/adquirente de serviço.',
  E0242:
    'O grupo de informações de endereço no exterior deve ser informado obrigatoriamente quando o tomador for identificado por NIF ou não NIF.',
  E0248: 'CNPJ do intermediário informado na DPS é inválido.',
  E0266: 'CPF do intermediário informado na DPS é inválido.',
  E0310:
    'O código de tributação nacional informado não existe conforme a lista de serviços nacional do Sistema Nacional NFS-e.',
  E0315: 'Não é permitido informar 000 para o codigo de tributação municipal na DPS.',
  E0322:
    'É obrigatório informar na DPS um item da NBS se for declarada qualquer informação de IBS/CBS.',
  E0370:
    'O grupo de informações de obra é obrigatório quando o código de tributação nacional pertencer a um dos subitens 07.02.01, 07.02.02, 07.04.01, 07.05,01, 07.05.02, 07.06.01, 07.06.02, 07.07.01, 07.08.01, 07.17.01, 07.19.01, 1414.03 e 14.14.04 da lista de serviços.',
  E0372:
    'O grupo de informações de obra não é permitido quando o código de tributação nacional não pertencer a algum dos subitens 07.02.01, 07.02.02, 07.04.01, 07.05,01, 07.05.02, 07.06.01, 07.06.02, 07.07.01, 07.08.01, 07.17.01, 07.19.01, 1414.03 e 14.14.04 da lista de serviços, com exceção do código 99.01.01.',
  E0390:
    'O grupo de informações de Atividade/Evento é obrigatório quando o código de tributação nacional pertencer ao item 12 ou subitem 17.10 da lista de serviços.',
  E0392:
    'O grupo de informações de Atividade/Evento não é permitido quando o código de tributação nacional não pertencer ao item 12 ou subitem 17.10 da lista de serviços, com exceção do código 99.01.01.',
  E0424:
    'O valor recebido não deve ser informado na DPS quando o prestador, tomador ou intermediário do serviço for o emitente da DPS.',
  E0427:
    'O valor do serviço deve ser maior ou igual ao somatório dos valores informados para Desconto Incondicionado, Deduções/Reduções e Benefício Municipal.',
  E0428:
    'O valor do serviço deve ser maior ou igual ao somatório dos valores informados para Desconto Incondicionado, Desconto Condicionado, valores de tributos devidos CP, IRRF, CSLL e ISSQN se o valor deste tributo for retido.',
  E0431:
    'O valor do desconto incondicionado informado na DPS deve ser menor que o valor do serviço e maior que zero.',
  E0432:
    'O valor do desconto condicionado informado na DPS deve ser menor que o valor do serviço e maior que zero.',
  E0580:
    'Não é permitido haver retenção quando o campo referente à tributação do ISSQN indicar imunidade, exportação ou não incidência.',
  E0595: 'Não é permitido informar alíquota superior a 5%.',
  E0600:
    'Não é permitido informar a alíquota para prestador de serviço optante do simples nacional do tipo MEI.',
  E0602:
    'Não é permitido informar alíquota quando o campo referente à tributação do ISSQN indicar imunidade, exportação ou não incidência.',
  E0604:
    'Não é permitido informar alíquota quando o prestador de serviço possui algum regime especial de tributação.',
  E0676:
    'Não é permitido o preenchimento das informações relativas aos tributos federais quando o emitente for identificado como MEI na data de competência informada na DPS.',
  E0699:
    'O valor do tributo CP deve ser maior que zero e menor que o valor do serviço informado na DPS.',
  E0700:
    'O valor do tributo IRRF deve ser maior que zero e menor que o valor do serviço informado na DPS.',
  E0701:
    'O valor do tributo CSLL deve ser maior que zero e menor que o valor do serviço informado na DPS.',
  E0702:
    'Se o valor for informado, então deve ser igual ou maior que 0 e menor ou igual o valor do serviço.',
  E0703:
    'Se o valor for informado, então deve ser igual ou maior que 0 e menor ou igual o valor do serviço.',
  E0704:
    'Se o valor for informado, então deve ser igual ou maior que 0 e menor ou igual o valor do serviço.',
  E0706:
    'Se a alíquota for informada, então deve ser igual ou maior que 0 e menor ou igual a 100%.',
  E0707:
    'Se a alíquota for informada, então deve ser igual ou maior que 0 e menor ou igual a 100%.',
  E0708:
    'Se a alíquota for informada, então deve ser igual ou maior que 0 e menor ou igual a 100%.',
  E0710:
    'Para MEI o valor percentual aproximado do total dos tributos da alíquota do Simples Nacional (%) não pode ser informado.',
  E0712: 'Para ME/EPP o indicador de informação de valor total de tributos não pode ser informado.',
  E0713:
    'Para Não Optante do SN os campos, indicador de informação de valor total de tributos e percentual aproximado do total dos tributos da alíquota do Simples Nacional (%), não podem ser informado.',
  E0714: 'Arquivo enviado com erro na assinatura.',
  E0715: 'Certificado Digital da assinatura inválido.',
  E0717: 'A assinatura é obrigatória quando for enviado para o Web Service.',
  E0813:
    'O CNPJ autor informado no pedido de registro de evento não corresponde ao "AUTOR DO PEDIDO DE REGISTRO DE EVENTO" indicado na planilha "Tipo Eventos".',
  E0816:
    'O CPF autor informado no pedido de registro de evento não corresponde ao "AUTOR DO PEDIDO DE REGISTRO DE EVENTO" indicado na planilha "Tipo Eventos".',
  E0822:
    'O prazo para o cancelamento da NFS-e expirou, conforme parametrização do município emissor da NFS-e.',
  E0840:
    'O Sistema Nacional NFS-e não pode recepecionar o EVENTO DE CANCELAMENTO DE NFS-e pois, o evento de <nome_evento_vinculado_a_NFS-e> já está vinculado à NFS-e indicada no evento enviado, impedindo sua recepção.',
  E0848:
    'O Sistema Nacional NFS-e não pode recepecionar o EVENTO DE SOLICITAÇÃO DE ANÁLISE FISCAL PARA CANCELAMENTO DE NFS-e pois, o evento de <nome_evento_vinculado_a_NFS-e> já está vinculado à NFS-e indicada no evento enviado, impedindo sua recepção.',
  E0850:
    'É permitido declarar informações de IBS/CBS somente a partir da data de competência 01/01/2026.',
  E0855:
    'É obrigatório declarar informações de IBS/CBS quando a data de competência for igual ou posterior a 01/10/2026.',
  E0908:
    'Não é permitido identificar o destinatário quando o indicador do destinatário for igual a zero (indDest = 0).',
  E0910:
    'É obrigatório identificar o destinatário quando o indicador do destinatário for igual a um (indDest = 1).',
  E0911: 'CNPJ do destinatário informado na DPS é inválido.',
  E0913: 'CPF do destinatário informado na DPS é inválido.',
  E1200: 'Certificado de Transmissão Inválido',
  E1203: 'Certificado de Transmissão expirado',
  E1225: 'Falha na decodificação da base 64 da área de dados',
  E1226: 'Estrutura descompactada mal formada.',
  E1228: 'Uso de prefixo de namespace não permitido na área de dados descompactada.',
  E1229: 'XML não está utilizando codificação UTF8.',
  E1235: 'Falha no esquema XML do DF-e.',
  E1242: 'Tipo DF-e não tratado pelo Sistema Nacional NFS-e.',
  E1827:
    'Conteúdo do identificador informado no identificador do Pedido de Registro de Evento difere da concatenação dos campos correspondentes.',
  E1831:
    'O pedido de registro de evento não pode ser validado pois a NFS-e indicada não existe no Ambiente de Dados Nacional NFS-e.',
  E1845:
    'Ambiente informado diverge do ambiente de recebimento para o qual o emitente está enviando o evento.',
} as const

/** Messages that layout 1.01 words in another way, because the rule was narrower. */
const OLDER: Partial<Record<Code, string>> = {
  E0242:
    'O grupo de informações de endereço no exterior deve ser informado obrigatoriamente quando o tomador for identificado pelo NIF e o emitente por CNPJ.',
  E0390:
    'O grupo de informações de Atividade/Evento é obrigatório quando o código de tributação nacional pertencer ao item 12 da lista de serviços.',
  E0392:
    'O grupo de informações de Atividade/Evento não é permitido quando o código de tributação nacional não pertencer ao item 12 da lista de serviços, com exceção do código 99.01.01.',
  E0424:
    'O valor recebido não deve ser informado na DPS quando o prestador ou tomador do serviço for o emitente da DPS.',
  E0710: 'Para MEI pTotTribSN nunca poderá ser informado.',
  E0712: 'Para ME/EPP indTotTrib nunca poderá ser informado.',
}

export type Code = keyof typeof MESSAGES

export const reject = (code: Code, why: string): Rejection => ({
  code,
  message: MESSAGES[code],
  why,
})

/** Works in cents, so that sums do not gain or lose a fraction. */
export const cents = (text: string) => Math.round(Number(text || 0) * 100)
export const reais = (value: number) => (value / 100).toFixed(2)

/**
 * A percentage of an amount in cents. The percentages have two decimals, and as whole hundredths the
 * half cent is exact: 2.26% of R$ 25.00 is 56.5 cents, and 56.49999999999999 with decimals.
 */
const percent = (of: number, rate: number) => Math.round((of * Math.round(rate * 100)) / 10_000)

/** Who issues: the provider, the customer or the intermediary, according to tpEmit. */
export function issuerOf(info: XmlElement): Issuer {
  const who = { '2': 'toma', '3': 'interm' }[read(info, 'tpEmit')] ?? 'prest'
  const node = find(info, who)
  return { city: read(info, 'cLocEmi'), document: read(node, 'CNPJ') || read(node, 'CPF') }
}

export interface Totals {
  service: number
  /** Tax base of the city tax (ISS). */
  base: number
  /** In percent. Missing when the invoice does not show it. */
  rate?: number
  iss: number
  issWithheld: boolean
  withheld: number
  net: number
  discount: number
  adjustment: number
  benefit: number
  /** True when the rate came from the simulator and not from the document. */
  assumedRate: boolean
}

export function totals(info: XmlElement, defaultRate: number): Totals {
  const values = find(info, 'valores')
  const money = (path: string) => cents(read(values, path))
  const part = (path: string, of: number) => percent(of, Number(read(values, path) || 0))
  const service = money('vServPrest/vServ')
  const discount = money('vDescCondIncond/vDescIncond')
  const afterDiscount = service - discount
  const adjustment =
    money('vAjusteBC/vAjusteBCISSQN') ||
    part('vAjusteBC/pAjusteBCISSQN', afterDiscount) ||
    money('vDedRed/vDR') ||
    part('vDedRed/pDR', afterDiscount)
  const benefit =
    money('trib/tribMun/BM/vRedBCBM') ||
    part('trib/tribMun/BM/pRedBCBM', afterDiscount - adjustment)
  const base = afterDiscount - adjustment - benefit
  const given = read(values, 'trib/tribMun/pAliq')
  // The rate of each city is in a registry that only the real system has.
  const assumedRate =
    !given &&
    read(info, 'prest/regTrib/opSimpNac') === '1' &&
    read(info, 'prest/regTrib/regEspTrib') === '0' &&
    read(values, 'trib/tribMun/tribISSQN') === '1'
  const rate = given ? Number(given) : assumedRate ? defaultRate : undefined
  const iss = percent(base, rate ?? 0)
  const issWithheld = /^[23]$/.test(read(values, 'trib/tribMun/tpRetISSQN'))
  const federal =
    money('trib/tribFed/vRetCP') + money('trib/tribFed/vRetIRRF') + money('trib/tribFed/vRetCSLL')
  const withheld = federal + (issWithheld ? iss : 0)
  const net = afterDiscount - money('vDescCondIncond/vDescCond') - withheld
  return {
    service,
    base,
    ...(rate !== undefined && { rate }),
    iss,
    issWithheld,
    withheld,
    net,
    discount,
    adjustment,
    benefit,
    assumedRate,
  }
}

/**
 * The rules E0621 and E0625, about the ISS rate of a company in the Simples Nacional. They also
 * depend on the agreement between the city and the government, which only the real system knows, so
 * this is a warning and not a refusal.
 */
export function simplesRate(info: XmlElement): string | undefined {
  const city = find(info, 'valores/trib/tribMun')
  const regime = find(info, 'prest/regTrib')
  if (!city || read(regime, 'opSimpNac') !== '3' || read(regime, 'regApTribSN') !== '1') return
  // Some benefits of the city change the rule.
  if (read(city, 'tribISSQN') !== '1' || find(city, 'BM')) return
  const rate = read(city, 'pAliq')
  const real = 'Se o município tem convênio ativo, o serviço real recusa esta DPS'
  if (!/^[23]$/.test(read(city, 'tpRetISSQN'))) {
    return rate ? `${real} (E0625): sem retenção do ISS, tire o campo pAliq.` : undefined
  }
  if (!rate) {
    return `${real} (E0621): com retenção do ISS, informe pAliq. Sem ela, a nota saiu sem o valor retido.`
  }
  return Number(rate) < 1.8
    ? `${real} (E0621): com retenção do ISS, pAliq é de pelo menos 1.80. Veio ${rate}.`
    : undefined
}

const WORKS = new Set(
  '070201 070202 070401 070501 070502 070601 070602 070701 070801 071701 071901 141403 141404'.split(
    ' ',
  ),
)
/** 99.01.01 may carry any of the special groups. */
const ANY_GROUP = '990101'
/** From these dates the tax reform fields are mandatory, for most companies and for Simples. */
const REFORM = '2026-10-01'
const REFORM_FOR_SIMPLES = '2027-01-01'
/**
 * The Ato Conjunto RFB/CGIBS 7/2026 gave the services 1.03, 1.05, 1.09 and 16.01 more time, whatever
 * the regime. The spreadsheet does not have this date: see docs/regras.md.
 */
const REFORM_LATER = '2027-03-01'
const LATER_SERVICES = /^(0103|0105|0109|1601)/
/** Series from 50000 up belong to the government's own web and mobile issuers. */
const LAST_OWN_SERIES = 49999

export interface RuleContext {
  layout: Layout
  now: Date
  defaultRate: number
  /** What is known about an invoice, by its access key. */
  statusOf(key: string): 'valid' | 'cancelled' | undefined
  /** The access key that a DPS id already gave, if any. */
  keyOf(dpsId: string): string | undefined
}

/** Checks a DPS whose shape is already right and returns everything that is wrong with it. */
export function checkDps(info: XmlElement, context: RuleContext): Rejection[] {
  const { layout, now } = context
  const latest = layout === '1.02'
  const found: Rejection[] = []
  const add = (code: Code, why: string) =>
    found.push({ ...reject(code, why), message: (!latest && OLDER[code]) || MESSAGES[code] })
  const has = (path: string) => find(info, path) !== undefined
  const get = (path: string) => read(info, path)

  if (get('tpAmb') === '1') {
    add(
      'E0006',
      'tpAmb está 1 (produção). Aqui só entra nota de teste: use tpAmb 2. A notinha nunca recebe uma nota de verdade.',
    )
  }
  const issuer = issuerOf(info)
  const id = attribute(info, 'Id') ?? ''
  const expected = dpsId(issuer, get('serie'), get('nDPS'))
  if (id !== expected) {
    add(
      'E0004',
      `O Id é "${id}", mas os campos formam "${expected}": DPS + cLocEmi + 1 para CPF ou 2 para CNPJ + documento com 14 posições + série com 5 + número com 15.`,
    )
  } else {
    const key = context.keyOf(id)
    if (key) {
      add(
        'E0014',
        `Esta DPS já virou a nota ${key}. Se você estava tentando de novo, não emita outra: consulte GET /dps/${id} e guarde a chave. Se é outra venda, use o próximo número.`,
      )
    }
  }
  const issued = new Date(get('dhEmi'))
  if (issued > now) {
    add(
      'E0008',
      `dhEmi é ${get('dhEmi')}, que ainda não chegou. Confira o fuso: a hora de Brasília leva -03:00. Descontar um minuto evita erro por relógio adiantado.`,
    )
  }
  if (get('dCompet') > get('dhEmi').slice(0, 10)) {
    add('E0015', `dCompet (${get('dCompet')}) é depois do dia da emissão (${get('dhEmi')}).`)
  }
  if (Number(get('serie')) > LAST_OWN_SERIES) {
    add('E0010', `Sistemas próprios usam séries até ${LAST_OWN_SERIES}. Veio ${get('serie')}.`)
  }

  const kind = get('tpEmit')
  const byProvider = kind === '1'
  if (byProvider && has('cMotivoEmisTI')) add('E0029', 'Tire o campo cMotivoEmisTI.')
  if (latest && !byProvider && get('cMotivoEmisTI') !== '1') {
    add('E0031', 'Quando quem emite é o tomador ou o intermediário, use cMotivoEmisTI 1.')
  }
  if (latest && has('chNFSeRej')) add('E0034', 'Tire o campo chNFSeRej.')

  if (has('subst')) {
    const key = get('subst/chSubstda')
    if (!isAccessKey(key)) {
      add('E0042', `O último algarismo da chave ${key} não confere. Copie a chave de novo.`)
    } else if (issuerInKey(key) !== issuerInDps(expected)) {
      add('E0042', 'A nota a substituir é de outro emitente ou de outro município.')
    } else {
      const status = context.statusOf(key)
      if (!status) {
        add('E0044', `A nota ${key} não foi emitida nesta notinha. Ela esquece tudo ao desligar.`)
      } else if (status === 'cancelled') add('E0046', `A nota ${key} já está cancelada.`)
    }
    if (get('subst/cMotivo') === '99' && !has('subst/xMotivo')) {
      add('E0078', 'Explique o motivo em subst/xMotivo, com 15 caracteres ou mais.')
    }
  }

  const documents = [
    ['prest', 'E0080', 'E0096', 'prestador'],
    ['toma', 'E0188', 'E0206', 'tomador'],
    ['interm', 'E0248', 'E0266', 'intermediário'],
    [latest ? 'dest' : 'IBSCBS/dest', 'E0911', 'E0913', 'destinatário'],
  ] as const
  for (const [path, cnpjCode, cpfCode, who] of documents) {
    const cnpj = get(`${path}/CNPJ`)
    const cpf = get(`${path}/CPF`)
    const why = 'Os dois últimos algarismos não conferem com os outros.'
    if (cnpj && !isCnpj(cnpj)) add(cnpjCode, `CNPJ do ${who}: ${cnpj}. ${why}`)
    if (cpf && !isCpf(cpf)) add(cpfCode, `CPF do ${who}: ${cpf}. ${why}`)
  }
  if (byProvider) {
    if (has('prest/NIF')) add('E0112', 'Troque o NIF do prestador pelo CNPJ ou CPF.')
    if (has('prest/cNaoNIF')) add('E0114', 'Informe o CNPJ ou o CPF do prestador.')
    if (has('prest/end')) {
      add('E0128', 'Tire o grupo prest/end: o endereço vem do cadastro da empresa.')
    }
  } else {
    if (get('prest/cNaoNIF') === '0') add('E0115', 'Em prest/cNaoNIF, use 1 ou 2.')
    if (!has('prest/end')) add('E0129', 'Inclua o grupo prest/end.')
  }
  const regime = get('prest/regTrib/opSimpNac')
  const simples = regime === '3'
  if (!simples && has('prest/regTrib/regApTribSN')) {
    add('E0162', 'Tire regApTribSN, ou use opSimpNac 3 se a empresa é ME ou EPP do Simples.')
  }
  if (simples && !has('prest/regTrib/regApTribSN')) {
    add('E0166', 'Inclua regApTribSN. O valor 1 é tudo pago pelo Simples, inclusive o ISS.')
  }

  const withheldByCustomer = get('valores/trib/tribMun/tpRetISSQN') === '2'
  const identified = has('toma/CNPJ') || has('toma/CPF')
  if (latest) {
    const named = identified || has('toma/NIF')
    if (named && kind !== '2' && !has('toma/xNome')) add('E0233', 'Inclua toma/xNome.')
    const taxedThere = TAXED_AT_CUSTOMER.has(get('serv/cServ/cTribNac'))
    if (
      byProvider &&
      (withheldByCustomer || taxedThere) &&
      !(identified && has('toma/end/endNac'))
    ) {
      const reason = withheldByCustomer
        ? 'O tomador vai reter o ISS (tpRetISSQN 2)'
        : 'O ISS deste serviço é da cidade do tomador'
      add('E0241', `${reason}, então informe o CNPJ ou CPF dele e o endereço no Brasil.`)
    }
  }
  if (kind === '2' && has('toma/end/endNac')) add('E0236', 'Tire o grupo toma/end.')
  const foreign = has('toma/NIF') || (latest && has('toma/cNaoNIF'))
  if (foreign && (latest || issuer.document.length === 14) && !has('toma/end/endExt')) {
    add('E0242', 'Inclua toma/end/endExt com o endereço fora do Brasil.')
  }
  if (latest) {
    if (get('indDest') === '0' && has('dest')) add('E0908', 'Tire o grupo dest ou use indDest 1.')
    if (get('indDest') === '1' && !has('dest'))
      add('E0910', 'Inclua o grupo dest ou use indDest 0.')
  }

  const service = get('serv/cServ/cTribNac')
  if (!SERVICE_CODES.has(service)) {
    add(
      'E0310',
      `O código ${service} não está na lista nacional. São 6 algarismos: item, subitem e desdobro, como 010701.`,
    )
  }
  if (get('serv/cServ/cTribMun') === '000') add('E0315', 'Tire o campo cTribMun.')
  if (has('IBSCBS') && !has('serv/cServ/cNBS')) add('E0322', 'Inclua serv/cServ/cNBS.')
  const isEvent = service.startsWith('12') || (latest && service.startsWith('1710'))
  if (WORKS.has(service) && !has('serv/obra')) add('E0370', 'Inclua o grupo serv/obra.')
  if (!WORKS.has(service) && service !== ANY_GROUP && has('serv/obra')) {
    add('E0372', `O serviço ${service} não é de obra: tire o grupo serv/obra.`)
  }
  if (isEvent && !has('serv/atvEvento')) add('E0390', 'Inclua o grupo serv/atvEvento.')
  if (!isEvent && service !== ANY_GROUP && has('serv/atvEvento')) {
    add('E0392', `O serviço ${service} não é de evento: tire o grupo serv/atvEvento.`)
  }

  checkValues(info, context, add)

  const competence = get('dCompet')
  if (has('IBSCBS') && competence < '2026-01-01') {
    add('E0850', `A competência é ${competence}: tire o grupo IBSCBS.`)
  }
  const later = LATER_SERVICES.test(service)
  const since = later ? REFORM_LATER : regime === '1' ? REFORM : REFORM_FOR_SIMPLES
  if (latest && !has('IBSCBS') && competence >= since) {
    add(
      'E0855',
      later
        ? `Inclua o grupo IBSCBS. O prazo maior do serviço ${service} acabou em fevereiro de 2027.`
        : regime === '1'
          ? 'Inclua o grupo IBSCBS. Só quem é do Simples Nacional está dispensado, até o fim de 2026.'
          : 'Inclua o grupo IBSCBS. A dispensa do Simples Nacional acabou no fim de 2026.',
    )
  }
  return found
}

function checkValues(
  info: XmlElement,
  { defaultRate, layout }: RuleContext,
  add: (code: Code, why: string) => void,
): void {
  const has = (path: string) => find(info, `valores/${path}`) !== undefined
  const get = (path: string) => read(info, `valores/${path}`)
  const amount = totals(info, defaultRate)
  const { service } = amount
  const total = `R$ ${reais(service)}`

  if (has('vServPrest/vReceb') && (layout === '1.02' || read(info, 'tpEmit') !== '3')) {
    add('E0424', 'Tire vReceb e deixe só vServ.')
  }
  const inside = (path: string, code: Code) => {
    if (!has(path)) return
    const value = cents(get(path))
    if (value <= 0 || value >= service) {
      add(code, `Veio ${get(path)} para um serviço de ${total}. Se não há valor, tire o campo.`)
    }
  }
  inside('vDescCondIncond/vDescIncond', 'E0431')
  inside('vDescCondIncond/vDescCond', 'E0432')
  if (amount.base < 0) {
    add('E0427', `Os descontos e deduções passam do valor do serviço (${total}).`)
  }
  if (amount.net < 0) {
    add('E0428', `Os descontos e as retenções passam do valor do serviço (${total}).`)
  }

  const regime = read(info, 'prest/regTrib/opSimpNac')
  const taxed = get('trib/tribMun/tribISSQN') === '1'
  if (has('trib/tribMun') && !taxed && get('trib/tribMun/tpRetISSQN') !== '1') {
    add('E0580', 'Use tpRetISSQN 1 ou confira tribISSQN.')
  }
  if (has('trib/tribMun/pAliq')) {
    const rate = get('trib/tribMun/pAliq')
    const drop = 'Tire o campo pAliq.'
    if (Number(rate) > 5) add('E0595', `Veio ${rate}. O máximo é 5.00.`)
    if (regime === '2') add('E0600', drop)
    if (!taxed) add('E0602', drop)
    if (read(info, 'prest/regTrib/regEspTrib') !== '0') add('E0604', drop)
  }
  if (regime === '2' && has('trib/tribFed')) add('E0676', 'Tire o grupo tribFed.')
  inside('trib/tribFed/vRetCP', 'E0699')
  inside('trib/tribFed/vRetIRRF', 'E0700')
  inside('trib/tribFed/vRetCSLL', 'E0701')
  const estimates = [
    ['Fed', 'E0702', 'E0706'],
    ['Est', 'E0703', 'E0707'],
    ['Mun', 'E0704', 'E0708'],
  ] as const
  for (const [name, valueCode, rateCode] of estimates) {
    const value = get(`trib/totTrib/vTotTrib/vTotTrib${name}`)
    if (cents(value) > service) add(valueCode, `vTotTrib${name} (${value}) passa de ${total}.`)
    const rate = get(`trib/totTrib/pTotTrib/pTotTrib${name}`)
    if (Number(rate) > 100) add(rateCode, `pTotTrib${name} veio ${rate}.`)
  }
  const indicator = has('trib/totTrib/indTotTrib')
  const simplesRate = has('trib/totTrib/pTotTribSN')
  if (regime === '2' && simplesRate) add('E0710', 'Para MEI, use indTotTrib 0.')
  if (regime === '3' && indicator) {
    add('E0712', 'Para ME e EPP do Simples, troque indTotTrib por pTotTribSN.')
  }
  if (regime === '1' && (indicator || simplesRate)) {
    add('E0713', 'Para empresa fora do Simples, use vTotTrib ou pTotTrib.')
  }
}
