const $ = (selector) => document.querySelector(selector)
const API = '/SefinNacional'

/** Builds an element. Text always goes in as text, never as HTML. */
function h(name, props, ...children) {
  const node = document.createElement(name)
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === false) continue
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : value)
  }
  node.append(...children.flat().filter(Boolean))
  return node
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const reais = (cents) => money.format(cents / 100)
const clock = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' })
const moment = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
const day = (text) => text.split('-').reverse().join('/')
const dotted = (code) => code.replace(/^(..)(..)(..)$/, '$1.$2.$3')
const documentText = (text) =>
  text.length === 14
    ? text.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5')
    : text.replace(/^(...)(...)(...)(..)$/, '$1.$2.$3-$4')

/** The name, what the panel calls it, what happens, what to do about it, and the answer. */
const CHOICES = [
  [
    '',
    'Dá tudo certo',
    'A Sefin emite ou cancela e responde na hora.',
    'O seu sistema guarda a chave que veio na resposta.',
    '201',
  ],
  [
    'sem-resposta',
    'A resposta não chega',
    'A Sefin processa, mas a conexão cai antes da resposta.',
    'O certo é consultar a DPS antes de tentar de novo.',
    'Caiu',
  ],
  [
    'lenta',
    'A resposta demora',
    'A Sefin processa na hora e só responde depois da espera.',
    'O certo é esperar, ou consultar a DPS.',
    'Demora',
  ],
  [
    'erro-500',
    'Erro 500 depois de emitir',
    'A Sefin processa e responde que deu erro.',
    'O certo é consultar a DPS antes de tentar de novo.',
    '500',
  ],
  [
    'fora-do-ar',
    'Serviço fora do ar',
    'A Sefin responde 503 e não processa nada.',
    'O certo é tentar mais tarde, com a mesma DPS.',
    '503',
  ],
  [
    'limite',
    'Limite de chamadas',
    'A Sefin responde 429, diz quanto esperar e não processa nada.',
    'O certo é esperar o tempo que veio na resposta.',
    '429',
  ],
  [
    'duplicada',
    'DPS já usada',
    'A Sefin emite a nota, mas responde que a DPS é repetida.',
    'O certo é consultar a DPS e guardar a chave.',
    'E0014',
  ],
  [
    'cancelamento-recusado',
    'Cancelamento recusado',
    'Vale para o próximo cancelamento: o prazo passou.',
    'O certo é não marcar a nota como cancelada.',
    'E0822',
  ],
]

let state
let shown = null
let highest = 0
const opened = new Set()

/* The next request */

$('#options').append(
  ...CHOICES.map(([value, title, , , answer]) =>
    h(
      'label',
      { class: 'option' },
      h('input', { type: 'radio', name: 'failure', value }),
      h('strong', null, title),
      h('span', { 'aria-hidden': 'true' }, answer),
    ),
  ),
)

const form = $('#failure')
form.addEventListener('submit', (event) => event.preventDefault())
form.addEventListener('change', async () => {
  const { failure, times, seconds } = form.elements
  const body = { name: failure.value, times: times.value, seconds: seconds.value || 0 }
  await send('/_/failure', body)
})

function drawFailure({ failure }) {
  const { elements } = form
  const chosen = failure?.name ?? ''
  for (const option of elements.failure) option.checked = option.value === chosen
  const [, title, text, advice] = CHOICES.find(([value]) => value === chosen)
  $('#caption-title').textContent = title
  $('#caption-text').textContent = text
  $('#caption-advice').textContent = advice
  if (!playing) drawScene()
  $('#tuning').hidden = !failure
  $('#seconds-field').hidden = !['lenta', 'limite'].includes(failure?.name)
  if (!failure) return
  const times = String(failure.times)
  if (![...elements.times.options].some(({ value }) => value === times)) {
    elements.times.append(h('option', { value: times }, `os próximos ${times}`))
  }
  elements.times.value = times
  if (document.activeElement !== elements.seconds) elements.seconds.value = failure.seconds
}

/* The scene: each request goes to the tax office, and the answer comes back, or does not */

const GO = [49.7, 68.8]
const BACK = [70.6, 49.7]
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let lastSeen
/** Requests whose answer is still being held by the tax office. */
const held = new Set()
let moves = Promise.resolve()
/** How many movements are still being shown. */
let playing = 0

function drawScene(name = state.failure?.name ?? '', status) {
  $('#scene').dataset.failure = name
  $('#tag-back').textContent =
    name === 'lenta' && state.failure
      ? `${state.failure.seconds} s`
      : status || CHOICES.find(([value]) => value === name)[4]
}

const isWaiting = ({ status, failure, summary }) =>
  !status && failure === 'lenta' && !summary.includes('desistiu')

function watchCalls({ exchanges }) {
  for (const call of exchanges) {
    if (!held.has(call.id) || isWaiting(call)) continue
    held.delete(call.id)
    show(() => playAnswer(call))
  }
  const [latest] = exchanges
  const isNew = latest && lastSeen !== undefined && latest.id > lastSeen
  lastSeen = latest?.id ?? 0
  if (!isNew) return
  if (isWaiting(latest)) held.add(latest.id)
  show(async () => {
    await playRequest(latest)
    if (!isWaiting(latest)) await playAnswer(latest)
  })
}

function show(play) {
  if (calm.matches || document.hidden) return
  playing++
  moves = moves
    .then(play)
    .catch(() => {})
    .finally(() => {
      if (!--playing) drawScene()
    })
}

function movePaper(kind) {
  const paper = $('#paper')
  paper.className = `paper ${kind}`
  paper.hidden = false
  return {
    to: (frames, duration) =>
      paper.animate(frames, { duration, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' })
        .finished,
    done() {
      paper.hidden = true
      for (const animation of paper.getAnimations()) animation.cancel()
    },
  }
}

const at = (x, top, more) => ({ left: `${x}%`, top: `${top}%`, opacity: 1, ...more })

async function playRequest({ status, failure }) {
  // The failure was used up by this request, and the scene shows it until the end.
  drawScene(failure ?? (status >= 400 ? 'recusada' : ''), status)
  const { to, done } = movePaper('')
  await to([at(GO[0], 68.2), at(GO[1], 68.2)], 620)
  await to([at(GO[1], 68.2, { opacity: 0 })], 140)
  done()
}

async function playAnswer({ status, failure }) {
  drawScene(failure ?? (status >= 400 ? 'recusada' : ''), status)
  const lost = !status
  const { to, done } = movePaper(status >= 400 ? 'bad' : 'good')
  const end = lost ? 60 : BACK[1]
  await to([at(BACK[0], 79.6), at(end, 79.6)], lost ? 420 : 680)
  const fall = lost ? { transform: 'translate(-50%, 60%) rotate(-38deg)' } : {}
  await to([at(end, 79.6, { opacity: 0, ...fall })], lost ? 520 : 200)
  done()
  await new Promise((resolve) => setTimeout(resolve, 900))
}

/* Sales */

const MARKS = {
  good: 'M3.500 8.500 6.700 11.500 12.500 4.800',
  bad: 'M8 4v4.800M8 11.700v.1',
  none: 'M4 8h8',
}

/** A small drawing beside the text, which already says the same. */
function mark(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', MARKS[kind])
  svg.append(path)
  return svg
}

function verdict(sale, invoices) {
  const last = invoices.at(-1)
  const valid = invoices.filter(({ status }) => status === 'valid')
  if (sale.verdict === 'none') {
    const call = state.exchanges.find((item) => item.sale === sale.id)
    const reason = call?.summary ?? 'sem registro'
    return [`Nenhuma nota saiu. Último envio: ${reason.replace(/\.$/, '')}.`, false]
  }
  if (sale.verdict === 'twice') {
    const numbers = valid.map(({ number }) => `nº ${number}`)
    return [
      `${valid.length} notas para a mesma venda: ${numbers.join(' e ')}. Uma delas precisa ser cancelada. Antes de reenviar, consulte a DPS que ficou sem resposta.`,
      true,
    ]
  }
  if (sale.verdict === 'lost') {
    return [
      [
        'A nota saiu e o seu sistema não sabe. Antes de tentar de novo, ele deve consultar:',
        copyable(`GET /dps/${valid[0].dpsId}`),
      ],
      true,
    ]
  }
  if (invoices.some(({ cancellation }) => cancellation === 'lost')) {
    return ['A nota foi cancelada e o seu sistema não sabe: para ele, ainda vale.', true]
  }
  if (sale.verdict === 'cancelled') {
    const by = state.invoices.find(({ key }) => key === last.replacedBy)
    return [by ? `Nota substituída pela nº ${by.number}.` : 'Nota cancelada.', false]
  }
  if (valid[0].cancellation === 'refused') {
    return ['O cancelamento foi recusado. A nota continua valendo.', true]
  }
  return ['Uma nota, e o seu sistema sabe dela.', false]
}

/** A piece of text that is copied with a click. */
const copyable = (text) =>
  h(
    'button',
    { type: 'button', class: 'address', onclick: () => copy(text), title: 'Copiar' },
    h('code', null, text),
  )

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    toast('Copiado.')
  } catch {
    toast('O navegador não deixou copiar. Selecione o texto e copie.')
  }
}

function drawPair(invoice) {
  const { number, status, known, cancellation, issuedAt, key } = invoice
  const cancelled = status === 'cancelled'
  const thinksValid = !cancelled || cancellation === 'lost'
  const numberOf = () => h('span', { class: 'number' }, `Nº ${number}`)
  return h(
    'button',
    { type: 'button', class: 'pair', onclick: () => showNote(key), 'data-key': key },
    h(
      'span',
      { class: `slip${cancelled ? ' void' : ''}` },
      numberOf(),
      cancelled ? 'Cancelada' : `Emitida às ${clock.format(new Date(issuedAt))}`,
    ),
    known
      ? h(
          'span',
          { class: `slip yours${thinksValid ? '' : ' void'}` },
          numberOf(),
          cancelled ? (thinksValid ? 'Ainda consta como válida' : 'Cancelada') : 'Sabe da nota',
        )
      : h('span', { class: 'slip yours gone' }, 'Não sabe desta nota'),
  )
}

function drawSale(sale, invoices, fresh) {
  const [text, bad] = verdict(sale, invoices)
  const kind = bad ? 'bad' : sale.verdict === 'none' ? 'none' : 'good'
  const tries = sale.attempts === 1 ? '1\u00a0envio' : `${sale.attempts}\u00a0envios`
  return h(
    'article',
    { class: `sale${fresh ? ' fresh' : ''}` },
    h(
      'header',
      null,
      h('h3', null, sale.customer),
      h('p', { class: 'amount' }, reais(sale.amount)),
      h('p', { class: 'what' }, `${sale.description || 'Sem descrição'}, ${tries}`),
    ),
    h(
      'div',
      { class: 'copies' },
      invoices.length
        ? invoices.map(drawPair)
        : h(
            'div',
            { class: 'pair' },
            h('span', { class: 'slip blank' }, 'Nenhuma nota'),
            h('span', { class: 'slip blank' }, 'Nenhuma nota'),
          ),
      h('div', { class: `verdict ${kind}` }, mark(kind), h('p', null, text)),
    ),
  )
}

const invoicesOf = ({ keys }, invoices) =>
  keys.map((key) => invoices.find((invoice) => invoice.key === key)).filter(Boolean)

function summary(sales, invoices) {
  if (!sales.length) return ''
  const bad = sales.filter((sale) => verdict(sale, invoicesOf(sale, invoices))[1]).length
  const total = sales.length === 1 ? '1 venda' : `${sales.length} vendas`
  if (!bad) return `${total}, nenhuma com problema`
  return `${total}, ${bad} com problema`
}

function drawSales({ sales, invoices }) {
  $('#reset').hidden = !sales.length && !state.exchanges.length
  $('#columns').hidden = !sales.length
  $('#summary').textContent = summary(sales, invoices)
  if (!sales.length) {
    $('#sales').replaceChildren(
      h(
        'div',
        { class: 'empty' },
        h(
          'div',
          { class: 'pair' },
          h('span', { class: 'slip' }, 'A via branca é a nota que ficou na Sefin.'),
          h('span', { class: 'slip yours' }, 'A via rosa é a nota que o seu sistema conhece.'),
        ),
        h(
          'p',
          null,
          'Aponte o seu sistema para ',
          h('code', null, location.origin + API),
          ' e emita uma nota. As duas vias precisam terminar iguais, mesmo quando a resposta não chega.',
        ),
      ),
    )
    return
  }
  const focused = document.activeElement?.dataset?.key
  $('#sales').replaceChildren(
    ...sales.map((sale) => {
      return drawSale(sale, invoicesOf(sale, invoices), highest > 0 && sale.id > highest)
    }),
  )
  highest = Math.max(highest, ...sales.map(({ id }) => id), 1)
  if (focused) $(`[data-key="${CSS.escape(focused)}"]`)?.focus()
}

/* Requests */

const failureTitle = (name) => CHOICES.find(([value]) => value === name)?.[1]

function drawCall(call) {
  const { id, status, method, path, summary, rejections, notices, failure, at, ms } = call
  const waiting = isWaiting(call)
  const label = status || (waiting ? 'Espera' : 'Caiu')
  const kind = waiting ? 'wait' : !status || status >= 400 ? 'bad' : 'good'
  const details = h(
    'details',
    { class: 'call', open: opened.has(id) },
    h(
      'summary',
      null,
      h('span', { class: `status ${kind}` }, String(label)),
      h('span', { class: 'say' }, summary),
      h('time', null, clock.format(new Date(at))),
    ),
    h(
      'div',
      { class: 'more' },
      h('p', { class: 'route' }, `${method} ${path}`),
      failure && h('p', null, `Falha escolhida: ${failureTitle(failure).toLowerCase()}.`),
      rejections.map(({ code, message, why }) =>
        h(
          'div',
          { class: 'why' },
          h('p', null, code && h('strong', null, `${code} `), why || message),
          why && h('p', { class: 'official' }, `Texto oficial: ${message}`),
        ),
      ),
      notices.map((text) => h('p', null, text)),
      h('p', null, `${ms} ms`),
    ),
  )
  details.addEventListener('toggle', () => {
    if (details.open) opened.add(id)
    else opened.delete(id)
  })
  return h('li', null, details)
}

function drawCalls({ exchanges }) {
  $('#calls').replaceChildren(
    ...(exchanges.length
      ? exchanges.map(drawCall)
      : [h('li', { class: 'nothing' }, 'Nenhum pedido ainda.')]),
  )
}

/* The invoice */

const box = (label, value, size = '', extra = '') =>
  h(
    'div',
    { class: `box ${size} ${extra}` },
    h('dt', null, label),
    h('dd', null, value || 'Não informado'),
  )
const party = ({ document: text, name }) =>
  [name, text && documentText(text)].filter(Boolean).join('\n')

function drawNote(invoice) {
  const { totals, events } = invoice
  const rate =
    totals.rate === undefined ? 'No Simples' : `${String(totals.rate).replace('.', ',')}%`
  const xml = h('pre', { class: 'xml', hidden: true, tabindex: '0' })
  const cancelled = invoice.status === 'cancelled'
  const replacement = state.invoices.find(({ key }) => key === invoice.replacedBy)
  return h(
    'article',
    { class: 'sheet' },
    h(
      'div',
      { class: 'note-head' },
      h('h2', { id: 'note-title', tabindex: '-1', autofocus: true }, 'Nota de serviço de teste'),
      h('p', { class: 'number' }, `Nº ${invoice.number}`),
    ),
    h('p', { class: 'novalue' }, 'Sem valor fiscal'),
    h(
      'div',
      { class: 'form' },
      h(
        'dl',
        { class: 'boxes' },
        box('Chave de acesso inventada', invoice.key.replace(/(.{4})/g, '$1 ').trim(), '', 'key'),
        box('Emitida em', moment.format(new Date(invoice.issuedAt)), 'w4'),
        box('Competência', day(invoice.competence), 'w4'),
        box('DPS', `Série ${invoice.series}, número ${invoice.dpsNumber}`, 'w4', 'wide'),
        box('Prestador', party(invoice.provider), 'w6', 'wide'),
        box('Tomador', party(invoice.customer), 'w6', 'wide'),
        box(`Serviço ${dotted(invoice.service)}`, invoice.description, '', 'tall'),
        box('Valor do serviço', reais(totals.service), 'w3'),
        box('Alíquota do ISS', rate + (totals.assumedRate ? ' (suposta)' : ''), 'w3'),
        box('ISS', totals.rate === undefined ? 'No Simples' : reais(totals.iss), 'w3'),
        box('Retenções', reais(totals.withheld), 'w3'),
        box('Valor líquido', reais(totals.net), '', 'total'),
      ),
      cancelled && h('p', { class: 'stamp', 'aria-hidden': 'true' }, 'CANCELADA'),
    ),
    (events.length > 0 || invoice.replaces) &&
      h(
        'ul',
        { class: 'history' },
        events.map(({ name, at, reason }) =>
          h('li', null, `${name}, ${moment.format(new Date(at))}${reason ? `: ${reason}` : ''}`),
        ),
        replacement && h('li', null, `Substituída pela nota nº ${replacement.number}.`),
      ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'plain',
          onclick: async ({ currentTarget }) => {
            if (xml.hidden) xml.textContent = await (await fetch(`/_/xml/${invoice.key}`)).text()
            xml.hidden = !xml.hidden
            currentTarget.textContent = xml.hidden ? 'Ver o XML' : 'Esconder o XML'
          },
        },
        'Ver o XML',
      ),
      !cancelled &&
        h(
          'button',
          { type: 'button', class: 'plain', onclick: () => cancel(invoice.key) },
          'Cancelar a nota',
        ),
      h('button', { type: 'button', class: 'solid', onclick: () => $('#note').close() }, 'Fechar'),
    ),
    xml,
  )
}

function showNote(key) {
  const invoice = state.invoices.find((item) => item.key === key)
  if (!invoice) return
  shown = { key, look: JSON.stringify(invoice) }
  $('#note-body').replaceChildren(drawNote(invoice))
  if (!$('#note').open) $('#note').showModal()
}

$('#note').addEventListener('close', () => (shown = null))
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
}

/* Actions */

let hide
function toast(text) {
  $('#toast').textContent = text
  clearTimeout(hide)
  hide = setTimeout(() => ($('#toast').textContent = ''), 6000)
}

async function send(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const answer = await response.json()
  if (!response.ok && path.startsWith('/_/')) toast(answer.message)
  return { ok: response.ok, answer }
}

/** Sends through the same address your system uses, so the chosen failure applies here too. */
async function submit(path, field, packed) {
  try {
    const { ok, answer } = await send(API + path, { [field]: packed })
    if (ok) return
    const [first] = answer.erros ?? [answer.erro].flat()
    toast([first.codigo, first.descricao].filter(Boolean).join(': '))
  } catch {
    toast('A resposta não chegou. Veja nas vendas o que ficou na Sefin.')
  }
}

$('#sample').addEventListener('click', async () => {
  const { answer } = await send('/_/sample', {})
  await submit('/nfse', 'dpsXmlGZipB64', answer.packed)
})

async function cancel(key) {
  const { ok, answer } = await send('/_/sample-cancellation', { key })
  if (ok) await submit(`/nfse/${key}/eventos`, 'pedidoRegistroEventoXmlGZipB64', answer.packed)
}

$('#reset').addEventListener('click', () => {
  highest = 0
  held.clear()
  return send('/_/reset', {})
})
$('#open-connect').addEventListener('click', () => $('#connect').showModal())
for (const button of document.querySelectorAll('.address')) {
  const text = button.dataset.text ?? location.origin + button.dataset.copy
  button.append(h('code', null, text))
  button.addEventListener('click', () => copy(text))
}

const events = new EventSource('/_/events')
events.addEventListener('message', ({ data }) => {
  state = JSON.parse(data)
  watchCalls(state)
  drawFailure(state)
  drawSales(state)
  drawCalls(state)
  const invoice = shown && state.invoices.find(({ key }) => key === shown.key)
  if (invoice && JSON.stringify(invoice) !== shown.look) showNote(shown.key)
})
events.addEventListener('error', () => toast('A notinha foi desligada. Ligue de novo no terminal.'))
events.addEventListener('open', () => toast(''))
