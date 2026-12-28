# 4lytics

Painel de análise de tráfego, conversões e desempenho web. Compare as origens de uma campanha, acompanhe cada etapa do funil e veja o tempo de carregamento medido no navegador dos visitantes.

O projeto está publicado e em uso.

[![CI](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml/badge.svg)](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml)

**[Abrir demonstração](https://pedrocatapano.github.io/4lytics/)** · [Funcionalidades](#funcionalidades) · [Executar localmente](#executar-localmente) · [Arquitetura](#arquitetura) · [Testes](#testes) · [English](README.en.md)

![Visão geral do tráfego na demonstração](docs/images/overview.png)

## Demonstração

A [demonstração pública](https://pedrocatapano.github.io/4lytics/) abre sem login e usa dados fictícios. A API do painel e o PostgreSQL rodam no próprio navegador, em WebAssembly, e por isso o primeiro acesso baixa o banco. Ela não recebe eventos de sites nem tem autenticação real, e recarregar a página descarta as alterações.

1. Em [Campanhas](https://pedrocatapano.github.io/4lytics/#campanhas), compare as duas origens de `lancamento`.
2. Em [Metas e funis](https://pedrocatapano.github.io/4lytics/#metas), selecione **Início do período de teste** para ver quantas sessões entraram no funil e quantas tiveram a conversão confirmada.
3. Em [Comparativos](https://pedrocatapano.github.io/4lytics/#comparativos), compare dois períodos de dias completos.
4. Em [Sessões e IPs](https://pedrocatapano.github.io/4lytics/#acessos), filtre por região no mapa e abra uma sessão para conferir visualizações, cliques e tempo ativo.
5. Em [Observabilidade](https://pedrocatapano.github.io/4lytics/#desempenho), escolha um tipo de dispositivo por vez e veja como as métricas mudam.

| [Distribuição geográfica](docs/images/geo.png) | [Desempenho](docs/images/performance.png) |
| --- | --- |
| ![Mapa geográfico](docs/images/geo.png) | ![Métricas de desempenho](docs/images/performance.png) |

## Funcionalidades

| Área | O que oferece |
| --- | --- |
| Tráfego | Série diária, ranking de páginas e origens, [comparação de períodos](docs/comparativos.md) e exportação em CSV |
| [Campanhas](docs/campanhas.md) | Catálogo de combinações UTM, sessões, contatos e taxa de conversão por campanha, origem ou mídia |
| [Metas e funis](docs/metas.md) | Sequências de duas a cinco etapas, com resultado informado pelo site e conversão confirmada pelo proprietário |
| [Comportamento](docs/comportamento.md) | Tempo ativo, engajamento, rolagem, [páginas, seções e caminhos](docs/paginas.md) |
| [Sessões e IPs](docs/acessos.md) | Histórico por sessão, filtros e mapa por país e região, só para o proprietário |
| [Desempenho](docs/desempenho.md) | LCP, INP e CLS no percentil 75, tempos de carregamento e erros no navegador |
| [Infraestrutura](docs/infraestrutura.md) | Verificação dos serviços da plataforma, com estimativa de armazenamento |
| [Sites](docs/instalacao.md) | Cadastro de origens e códigos, geração do SDK para HTML ou React e verificação da instalação |

## Stack

| Camada | Tecnologias |
| --- | --- |
| Painel | React, TypeScript e Vite |
| SDK | TypeScript, `web-vitals` e esbuild |
| APIs | Cloudflare Workers, Hono e Zod |
| Dados | PostgreSQL com políticas por linha (RLS), Hyperdrive no ambiente hospedado e PGlite no local |
| Autenticação | Supabase Auth com segundo fator (TOTP) |
| Testes | Vitest, Playwright e GitHub Actions |

## Executar localmente

Use Node.js 24 e npm. O coletor roda na máquina e o PostgreSQL em memória usa PGlite. Não é preciso ter conta externa ou chave de API.

~~~sh
git clone https://github.com/pedrocatapano/4lytics.git
cd 4lytics
npm ci
npm start
~~~

1. Abra o [painel vazio](http://127.0.0.1:4174/).
2. Na [página de teste](http://127.0.0.1:4174/visita), autorize a medição e interaja com a página.
3. Atualize o painel e confira a visita em **Sessões e IPs**. Ao reiniciar, o banco local é descartado.

Para abrir o painel já preenchido com dados fictícios, execute `npm run demo` e acesse a [loja de exemplo local](http://127.0.0.1:4175/). O roteiro da [demonstração](#demonstração) vale também para ela.

## Arquitetura

~~~mermaid
flowchart LR
  SDK[SDK no navegador] -->|Lotes de eventos| C[API de coleta]
  C -->|Gravação restrita| PG[(PostgreSQL)]
  UI[Painel React] -->|Login e segundo fator| Auth[Supabase Auth]
  UI -->|Token de acesso| A[API administrativa]
  A -->|Chaves públicas para validar o token| Auth
  A -->|Consultas por espaço de trabalho| PG
~~~

O diagrama mostra o ambiente hospedado. O [coletor](services/collector/app.ts) recebe os eventos dos sites. O navegador faz login direto no Supabase Auth, e a [API administrativa](services/admin/api.ts) valida o token e verifica a quais espaços de trabalho a conta tem acesso antes de consultar os dados. No modo local, perfis de teste substituem o Supabase.

### Decisões técnicas

| Questão | Implementação | Como verificar |
| --- | --- | --- |
| O que acontece se a resposta se perder após a gravação? | O [SDK](packages/tracker-sdk/index.ts) repete o envio uma vez com os mesmos identificadores, e o banco os usa para evitar duplicatas. | [Testes de reenvio do SDK](tests/tracker.test.ts) e [deduplicação via HTTP](tools/smoke.ts) |
| Quem pode ver o IP completo? | O sistema [cifra os endereços](services/address.ts) e as [políticas do banco](database/migrations/012_access_records.sql) restringem a leitura ao proprietário do espaço. | [Testes de acesso](tests/access.test.ts) |
| Como interpretar dias sem dados? | A [comparação de períodos](apps/dashboard/trends.ts) sinaliza os dias sem dados e omite a variação quando a cobertura é incompleta. As contagens sozinhas não distinguem falta de tráfego de falha na coleta. | [Testes de lacunas](tests/trends.test.ts) |
| Como o coletor trata picos de tráfego? | Valida os lotes, aplica um limite por site e responde com HTTP 429 quando a cota é excedida. | [Teste de carga local](tools/budget-test.ts), com `node tools/budget-test.ts` |

## Testes

~~~sh
npm run check
npm test
npm run smoke
npx playwright install chromium
npm run test:browser
npm run test:dashboard
~~~

A [integração contínua](.github/workflows/ci.yml) também executa testes em PostgreSQL 17 descartável e confere o empacotamento dos Workers. O [teste nativo](tools/postgres-test.ts) cria papéis e tabelas. Execute-o apenas em uma instância isolada.

## Conectar um site

Consulte o [guia do SDK](docs/instalacao.md) e a [API do painel](docs/painel.md). Para [hospedar o 4lytics](docs/configuracao.md), configure seu próprio [banco e a retenção dos dados](docs/banco.md), a autenticação, as conexões dos Workers, as chaves de criptografia e as origens autorizadas. Use os perfis da demonstração apenas na máquina local.

O SDK inicia desativado. A medição de sessões pode incluir o IP completo. Consulte as [regras de coleta e acesso](docs/acessos.md) antes de ativá-la. A localização é aproximada e várias pessoas podem compartilhar o mesmo IP.

[Licença MIT](LICENSE) · [Fontes cartográficas](docs/acessos.md#distribuição-geográfica)
