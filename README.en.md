# notinha

**Test Brazil's national service invoice (NFS-e Nacional) on your own machine. No paid certificate, no contact with government systems.**

[Em português](README.md)

![The notinha panel: at the top, your shop sends an invoice to the fake tax office and the answer is lost on the way. Below, each sale shows the white copy kept by the fake tax office and the pink copy your system knows about. One sale ended up with two invoices](assets/painel.webp)

"Notinha" is how Brazilians casually call a receipt. This one runs locally:

```bash
npx notinha
```

The panel opens in your browser (in Portuguese). Press **Emitir nota de exemplo**, or point your system to `http://localhost:4050/SefinNacional` to issue, query, cancel and replace invoices.

**Nothing it creates is a real invoice.** Every invoice says so, and a DPS (the request for an invoice) marked as production is refused.

## Why

Since November 1, 2026, small companies in the Simples Nacional tax regime issue service invoices through the national system, on its website or API ([Resolução CGSN 191/2026](https://economia.df.gov.br/documents/d/seec/resol-cgsn-n-191-2026-pdf)). There are good libraries to issue them. To test, the official service demands an ICP-Brasil certificate, and it does not fail when you need to see a failure.

## Break it on purpose

Pick what happens to the next request in the panel, with `--falha NAME`, or in code:

| Name                    | What happens                                                     |
| ----------------------- | ---------------------------------------------------------------- |
| `sem-resposta`          | The invoice is issued and the connection drops before the answer |
| `lenta`                 | The invoice is issued and the answer takes long                  |
| `erro-500`              | The invoice is issued and the answer is an error                 |
| `fora-do-ar`            | 503, nothing is issued                                           |
| `limite`                | 429 with `retry-after`, nothing is issued                        |
| `duplicada`             | The invoice is issued and the answer says the DPS was used       |
| `cancelamento-recusado` | The cancellation is refused and the invoice is still valid       |

The panel then shows whether the sale ended up with two invoices, with none, or with one your system does not know about.

## Connect your system

If you can change the address, use `http://localhost:4050/SefinNacional` (Sefin) and `http://localhost:4050/contribuintes` (ADN). It works from any language.

If the address is fixed inside a Node.js library:

```bash
npm install -D notinha
```

```bash
node --import notinha/register app.js
```

Calls to the official test environment made with `fetch` or `node:https` go to the notinha, and those to production are blocked with an error. The `undici` package used directly (`request`, `fetch`, `stream`, `Agent`, `Pool`, `Client`), `node:http2` and other connections of your own are not diverted: they are blocked for both environments, before they leave.

The block covers addresses that end in `nfse.gov.br`, inside the Node.js process. A connection straight to an IP address, or made by a program in another language that your system starts, is not covered.

No certificate? `npx notinha certificado` creates a worthless one to sign with (password `notinha`). `npx notinha --https` also opens an HTTPS address that asks for a client certificate, like the real service.

Tested with [open-nfse](https://github.com/fm-s/open-nfse) 0.12.2, [@brasil-fiscal/nfse](https://github.com/brasil-fiscal/nfse) 1.4.0 and [nfse-nacional](https://github.com/andrejfg/gerador-nfse-nacional-bun) 0.3.0: each one issued, queried and cancelled an invoice with only the address changed.

## In your tests

```js
import { start } from 'notinha'

const notinha = await start({ port: 0, failure: 'sem-resposta' })

// ...your system issues an invoice at `${notinha.url}/SefinNacional`...

const [sale] = notinha.simulator.sales.values()
console.log(notinha.simulator.verdict(sale))

await notinha.close()
```

The verdict is `ok`, `lost` (issued, and your system does not know), `twice`, `none` or `cancelled`.

## What it checks, and what it does not

It checks the structure of layouts 1.02 and 1.01, the integrity of the signature and the business rules that depend only on the document, including CNPJ with letters. Errors carry the official code and text, plus a plain explanation in Portuguese. [Every rule](docs/regras.md) names the government spreadsheet it came from.

It does not check the ICP-Brasil chain or revocation, or anything that depends on a registry (city agreements, tax rates, company status). It does not calculate IBS and CBS, and it does not produce the PDF. Some answers are assumptions where the documentation is silent: the shape of the event list, the 429, 500 and 503 answers, and the date from which IBS and CBS are mandatory (E0855) for Simples Nacional and for services 1.03, 1.05, 1.09 and 16.01, which follows the published acts and may differ from the official validator. The [Portuguese README](README.md#onde-ela-é-diferente-do-serviço-real) has the full list. Test on the official environment before going live.

## Safety

It listens only on your computer, with no option to change that. It never calls the government or anyone else, never asks for your private key, and writes nothing to disk except the test certificates you ask for. Everything is forgotten when it stops.

Needs Node.js 22.18 or newer. No dependencies.

## Alternative

[nfse-sandbox](https://github.com/thorgus-services/nfse-sandbox) also simulates this API. It is written in Python and has no panel.

## License

MIT. The panel's fonts, Onest and Unbounded, use the [SIL Open Font License](panel/FONTS-LICENSE.txt). Independent project, not affiliated with any government body.
