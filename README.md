# notinha

**Teste a emissão da NFS-e Nacional no seu computador, sem certificado pago e sem tocar no sistema do governo.**

[In English](https://github.com/marden-melo/notinha/blob/main/README.en.md)

![Painel da notinha: no alto, a sua loja envia a nota para a Sefin de mentira, e a resposta cai no caminho. Embaixo, cada venda mostra a via branca, que ficou na Sefin de mentira, e a via rosa, que o seu sistema conhece. Uma venda ficou com duas notas](https://raw.githubusercontent.com/marden-melo/notinha/main/assets/painel.webp)

```bash
npx notinha
```

O painel abre no navegador. Aperte **Emitir nota de exemplo** ou aponte o seu sistema para `http://localhost:4050/SefinNacional` e emita, consulte, cancele e substitua notas.

**Nada que sai daqui é nota de verdade.** Cada nota leva a marca "sem valor fiscal", e a notinha recusa qualquer DPS marcada como produção.

## Por que ela existe

Desde 1º de novembro de 2026, as micro e pequenas empresas do Simples Nacional emitem a nota de serviço pelo Emissor Nacional, no site ou pela API ([Resolução CGSN 191/2026](https://economia.df.gov.br/documents/d/seec/resol-cgsn-n-191-2026-pdf)). Já existem boas bibliotecas para emitir. Para testar, porém, o serviço oficial exige certificado ICP-Brasil, e ele não falha quando você precisa ver o que acontece na falha.

## O que dá errado na vida real, e você testa aqui

Escolha no painel o que acontece com o próximo envio. A cena no alto mostra o pedido indo, a resposta voltando e onde ela se perde:

| No painel                 | No terminal e no código | O que acontece                             | O que o seu sistema deve fazer          |
| ------------------------- | ----------------------- | ------------------------------------------ | --------------------------------------- |
| A resposta não chega      | `sem-resposta`          | A nota sai, mas a conexão cai antes        | Consultar a DPS antes de tentar de novo |
| A resposta demora         | `lenta`                 | A nota sai na hora, a resposta não         | Esperar, ou consultar a DPS             |
| Erro 500 depois de emitir | `erro-500`              | A nota sai e a resposta diz que deu erro   | Consultar a DPS antes de tentar de novo |
| Serviço fora do ar        | `fora-do-ar`            | Responde 503 e não emite                   | Tentar mais tarde, com a mesma DPS      |
| Limite de chamadas        | `limite`                | Responde 429 e não emite                   | Esperar o tempo que veio na resposta    |
| DPS já usada              | `duplicada`             | A nota existe, e a resposta é E0014        | Consultar a DPS e guardar a chave       |
| Cancelamento recusado     | `cancelamento-recusado` | O prazo passou (E0822) e a nota ainda vale | Não marcar a nota como cancelada        |

Depois, olhe a venda. A via branca é o que ficou na Sefin; a rosa, o que o seu sistema sabe. O painel avisa quando a mesma venda terminou com **duas notas**, com uma nota que o seu sistema **não conhece** ou **sem nota**.

Direto do terminal:

```bash
npx notinha --falha sem-resposta --vezes 3
```

## Ligar no seu sistema

### Se você consegue trocar o endereço

| Serviço                 | Endereço                              |
| ----------------------- | ------------------------------------- |
| Sefin Nacional          | `http://localhost:4050/SefinNacional` |
| ADN, para contribuintes | `http://localhost:4050/contribuintes` |

O caminho depois do endereço e o corpo não mudam. Serve para qualquer linguagem.

### Node.js, se o endereço é fixo na biblioteca

```bash
npm install -D notinha
```

```bash
node --import notinha/register app.js
```

As chamadas feitas com `fetch` ou `node:https` para a produção restrita vão para a notinha, e as feitas para a produção são barradas com um erro. O pacote `undici` usado direto (`request`, `fetch`, `stream`, `Agent`, `Pool`, `Client`), o `node:http2` e outras conexões próprias não são desviados: são barrados nos dois ambientes, antes de sair.

O bloqueio vale para os endereços terminados em `nfse.gov.br`, dentro do processo do Node.js. Ficam de fora uma conexão feita direto para um endereço IP e as de programas em outra linguagem que o seu sistema abra.

Os processos do Node.js que o seu sistema abre também são desviados e bloqueados, a não ser que você troque a variável `NODE_OPTIONS` deles.

O registro se recusa a rodar com `NODE_ENV=production`, também nesses processos. Se a notinha estiver em outra porta, informe em `NOTINHA_URL`.

### Ainda não tem certificado?

```bash
npx notinha certificado
```

O comando cria a pasta `notinha-certificados`, com um `empresa.pfx` de uma empresa inventada (senha `notinha`). O seu sistema assina com ele, e nenhum serviço de verdade o aceita. Com `--cnpj`, você escolhe o CNPJ, com letras também.

O serviço real só atende em HTTPS com certificado de cliente. Para testar essa parte:

```bash
npx notinha --https
```

O endereço passa a ser `https://localhost:4051/SefinNacional`. Diga ao seu sistema para confiar em `notinha-certificados/ac.pem`.

### Bibliotecas testadas

Estas emitiram, consultaram e cancelaram uma nota aqui, trocando só o endereço:

| Biblioteca                                                             | Versão | Como                                 |
| ---------------------------------------------------------------------- | ------ | ------------------------------------ |
| [open-nfse](https://github.com/fm-s/open-nfse)                         | 0.12.2 | Opção `endpoints`, nos dois leiautes |
| [@brasil-fiscal/nfse](https://github.com/brasil-fiscal/nfse)           | 1.4.0  | `notinha/register`                   |
| [nfse-nacional](https://github.com/andrejfg/gerador-nfse-nacional-bun) | 0.3.0  | `notinha/register`                   |

A [nfse-br](https://github.com/caioagiani/nfse-br) 2.5.1 recebe E1235: ela envia o leiaute 1.01 com o campo `finNFSe` em um lugar que o esquema oficial só aceita no 1.02.

## Nos seus testes

```js
import { start } from 'notinha'

const notinha = await start({ port: 0, failure: 'sem-resposta' })

// ...seu sistema emite uma nota em `${notinha.url}/SefinNacional`...

const [venda] = notinha.simulator.sales.values()
console.log(notinha.simulator.verdict(venda))

await notinha.close()
```

| Resposta    | Significa                                     |
| ----------- | --------------------------------------------- |
| `ok`        | Uma nota, e o seu sistema sabe dela           |
| `lost`      | A nota saiu e o seu sistema não sabe          |
| `twice`     | A mesma venda tem duas notas valendo, ou mais |
| `none`      | Nenhuma nota saiu                             |
| `cancelled` | Todas as notas da venda foram canceladas      |

Para mudar no meio do teste, use `notinha.simulator.fail('erro-500', { times: 2 })` e `notinha.simulator.heal()`. `createDps()` e `createCancellation()` devolvem XML já assinado, para quando você só precisa de um documento válido.

Dois envios contam como a mesma venda quando têm o mesmo identificador de DPS. Também contam quando têm o mesmo tomador, valor, serviço, descrição e competência, enquanto o seu sistema não souber de nenhuma nota dela.

## O que ela confere

- O XML: estrutura do leiaute 1.02 e do 1.01, codificação e tamanho.
- A assinatura: se cobre a DPS inteira e se nada mudou depois de assinar.
- As regras que dá para conferir só com o documento: identificador, datas, série, CNPJ e CPF (com letras também), regime tributário, código do serviço, retenções, descontos e IBS/CBS.

O erro vem com o código e o texto oficiais. O `complemento` diz, em português claro, o que está errado e como arrumar:

```json
{
  "codigo": "E0080",
  "descricao": "CNPJ do prestador informado na DPS é inválido.",
  "complemento": "CNPJ do prestador: 11222333000180. Os dois últimos algarismos não conferem com os outros."
}
```

A [lista de regras](https://github.com/marden-melo/notinha/blob/main/docs/regras.md) mostra cada código e a planilha do governo de onde ele veio.

## Onde ela é diferente do serviço real

Passar aqui não garante passar lá. Antes de emitir de verdade, faça um teste na produção restrita.

**Não confere:**

- Se o certificado é da ICP-Brasil ou foi revogado. Se ele não é do emitente, a notinha só avisa.
- O que depende de cadastro: inscrição municipal, convênio, serviços e alíquotas de cada cidade, situação no Simples. Sem alíquota na DPS, ela supõe 5% (mude com `--iss`).
- O conteúdo de alguns grupos: imóveis, bens móveis, condomínios, ajustes e deduções da base e reembolsos. Quando um deles aparece, ela avisa.

**Não faz:**

- O cálculo do IBS e da CBS na nota. O grupo é aceito na DPS, mas os valores não aparecem na resposta.
- DANFSe em PDF, parâmetros municipais, decisão judicial e eventos de manifestação. Essas rotas respondem 501.

**Supõe, porque não achamos na documentação:**

- O formato da lista em `GET /nfse/{chave}/eventos` e as respostas 429, 500 e 503.
- As mensagens de nota não encontrada e de chave do endereço diferente da do XML vão sem código, porque não achamos um código oficial.

- A data em que o IBS e a CBS passam a ser obrigatórios (E0855) segue os Atos Conjuntos RFB/CGIBS 7 e 27/2026: março de 2027 para o Simples Nacional e para os serviços 1.03, 1.05, 1.09 e 16.01. Não confirmamos se o validador oficial faz o mesmo. [Veja as datas](https://github.com/marden-melo/notinha/blob/main/docs/regras.md#a-data-do-e0855).

**Também muda:**

- Os erros de evento vêm em uma lista. O Swagger mostra um objeto, mas a open-nfse registrou uma lista no serviço real.
- O leiaute 1.01 é aceito, para quem está migrando. O 1.02 é o que está nos documentos atuais da produção restrita.
- Só as capitais aparecem com o nome da cidade. As outras ficam com o código.

Achou outra diferença? [Conte para nós](https://github.com/marden-melo/notinha/issues): é a ajuda que mais vale.

## Segurança

- Só o seu computador acessa a notinha. Não existe opção para abrir para a rede, e outros sites abertos no navegador são barrados.
- Ela nunca chama o governo nem nenhum outro endereço.
- Nada é gravado em disco, a não ser a pasta de certificados de teste, quando você pede. Ao desligar, ela esquece todas as notas.
- Ela nunca pede a sua chave privada. O certificado da conexão é lido e esquecido. O que vai dentro da assinatura é público, fica só na memória, com a nota, e não aparece no painel.

Mesmo assim, use dados inventados.

## Opções

```
-p, --porta N         porta do simulador e do painel (padrão: 4050)
    --https           abre também em HTTPS, que pede certificado de cliente
    --porta-https N   porta do HTTPS (padrão: a do simulador mais 1)
-f, --falha NOME      faz o próximo envio dar errado
    --vezes N         quantos envios dão errado: um número ou sempre (padrão: 1)
    --segundos N      espera da falha lenta e da limite (padrão: 30)
    --iss N           alíquota usada quando a DPS não traz (padrão: 5)
    --sem-abrir       não abre o painel no navegador
```

Precisa do Node.js 22.18 ou mais novo. O pacote não tem nenhuma dependência.

## Outras opções

O [nfse-sandbox](https://github.com/thorgus-services/nfse-sandbox) também simula a API da NFS-e Nacional. É feito em Python, sem painel, e pode servir melhor se o seu projeto já usa Python.

## Contribuir

Faltou uma regra, uma rota ou um jeito de dar errado? [Abra uma issue](https://github.com/marden-melo/notinha/issues) ou veja [como contribuir](https://github.com/marden-melo/notinha/blob/main/CONTRIBUTING.md). Código e conversa podem ser em português.

## Apoiar

A notinha é grátis e vai continuar assim. Se ela economizou o seu tempo, você pode [apoiar pelo Mercado Pago](https://link.mercadopago.com.br/hangup), com qualquer valor, ou pelo [GitHub Sponsors](https://github.com/sponsors/marden-melo), que aceita gente de qualquer país. Também ajuda deixar uma estrela, para que mais gente a encontre.

## Licença

MIT. As fontes do painel, Onest e Unbounded, usam a [SIL Open Font License](https://github.com/marden-melo/notinha/blob/main/panel/FONTS-LICENSE.txt).

Projeto independente, sem vínculo com a Receita Federal, com o Comitê Gestor da NFS-e nem com nenhuma prefeitura.
