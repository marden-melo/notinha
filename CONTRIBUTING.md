# Como contribuir

Obrigado por ajudar. Issues e pull requests podem ser em português ou inglês. O código, os commits e os comentários ficam em inglês; o que aparece para quem usa fica em português.

## Escolha algo

- As [boas para começar](https://github.com/marden-melo/notinha/labels/good%20first%20issue) dizem em qual arquivo mexer. Deixe um comentário para duas pessoas não fazerem a mesma coisa.
- O serviço real responde de outro jeito? Isso vale muito: abra uma issue com o link da documentação ou a resposta de verdade, sem certificado e sem dados de clientes.
- Correção pequena pode ir direto no pull request. Para algo novo, abra uma issue antes.

## Prepare

Você precisa do Node.js 22.18 ou mais novo e do [pnpm](https://pnpm.io/pt/installation).

```sh
git clone https://github.com/SEU-NOME/notinha
cd notinha
pnpm install
pnpm run check
```

O `pnpm run check` confere os tipos, o estilo e os testes, igual ao GitHub. O Node roda os arquivos TypeScript direto, então não precisa compilar nada enquanto trabalha:

```sh
node src/cli.ts
```

## Onde fica cada coisa

| Arquivo              | O que faz                                                |
| -------------------- | -------------------------------------------------------- |
| `src/rules.ts`       | As regras de negócio, com os códigos e textos oficiais   |
| `src/layout.ts`      | Os campos dos leiautes 1.02 e 1.01                       |
| `src/services.ts`    | A lista nacional de serviços                             |
| `src/simulator.ts`   | Guarda as notas e as vendas e provoca as falhas          |
| `src/api.ts`         | As rotas da Sefin Nacional e do ADN                      |
| `src/nfse.ts`        | Monta a NFS-e e os eventos                               |
| `src/xml.ts`         | Lê o XML e escreve a forma canônica que a assinatura usa |
| `src/signature.ts`   | Confere e faz assinaturas                                |
| `src/certificate.ts` | Cria os certificados de teste                            |
| `src/server.ts`      | O servidor, o painel e a proteção contra outros sites    |
| `src/register.ts`    | Desvia as chamadas do seu sistema para a notinha         |
| `src/cli.ts`         | A linha de comando                                       |
| `panel/`             | O painel, sem framework nem compilar                     |

## Regras novas

Toda regra vem de um documento oficial, com o código e o texto iguais aos de lá. Coloque no pull request o link do documento, a aba e a linha, e acrescente a regra em `docs/regras.md`. Sem fonte, a regra não entra: preferimos dizer que não conferimos a inventar um erro.

Não copie para cá os esquemas XSD nem as planilhas do governo: a licença do site não permite distribuir versões modificadas.

## Pull requests

- Uma mudança por pull request.
- Corrigiu um erro? Inclua um teste que falha sem a sua correção.
- Rota nova? Teste com uma das bibliotecas que já existem.
- O pacote não tem dependências. Queremos que continue assim.

Você vai ter resposta, mesmo que seja um não. Se passar uma semana em silêncio, comente no pull request.
