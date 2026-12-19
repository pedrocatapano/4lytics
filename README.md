# 4lytics

**[Abrir demonstração](https://pedrocatapano.github.io/4lytics/)** · Explore o painel sem login. Os dados são fictícios e as alterações ficam na aba até recarregar. O primeiro acesso baixa o PostgreSQL em WebAssembly.

**Análise de tráfego e observabilidade web** · [English](README.en.md) · [Executar localmente](#executar-localmente) · [Arquitetura](#arquitetura) · [Configuração própria](docs/configuracao.md)

[![CI](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml/badge.svg)](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml) · [MIT](LICENSE) · TypeScript · React · PostgreSQL · Cloudflare Workers

Uma campanha trouxe mais visitas. Quais páginas ganharam tráfego? Quantas sessões chegaram ao contato? O tempo de carregamento mudou no celular? O 4lytics reúne essas perguntas em um painel com comparações por período, navegação e desempenho do navegador.

![Visão geral do tráfego na demonstração](docs/images/overview.png)

*As capturas usam a loja de demonstração e dados fictícios.*

## Executar localmente

Use Node.js 24 e npm. O coletor roda na máquina e o PostgreSQL em memória usa PGlite. Você pode testar sem conta externa ou chave de API.

~~~sh
git clone https://github.com/pedrocatapano/4lytics.git
cd 4lytics
npm ci
npm start
~~~

1. Abra o [painel vazio](http://127.0.0.1:4174/).
2. Na [página de teste](http://127.0.0.1:4174/visita), autorize a medição e interaja com a página.
3. Atualize o painel e confira a visita em **Sessões e IPs**. Ao reiniciar, o banco local é descartado.

### Demonstração opcional

Execute `npm run demo` e abra o [painel da loja de exemplo](http://127.0.0.1:4175/). Esse modo usa tráfego fictício.

1. Em **Visão geral**, escolha um período e compare dias completos em **Comparativos**.
2. Em **Sessões e IPs**, filtre por região e abra uma sessão para conferir visualizações, cliques e tempo ativo.
3. Em **Observabilidade**, compare as métricas de desempenho entre diferentes tamanhos de tela.

| [Distribuição geográfica](docs/images/geo.png) | [Desempenho](docs/images/performance.png) |
| --- | --- |
| ![Mapa geográfico](docs/images/geo.png) | ![Métricas de desempenho](docs/images/performance.png) |

## Arquitetura

~~~mermaid
flowchart LR
  SDK[SDK no navegador] -->|Lotes de eventos| C[API de coleta]
  C -->|Gravação restrita| PG[(PostgreSQL)]
  UI[Painel React] --> A[API administrativa]
  A -->|Consultas por espaço de trabalho| PG
  A --> Auth[Supabase Auth no ambiente hospedado]
~~~

O [coletor](services/collector/app.ts) recebe os eventos dos sites. A [API administrativa](services/admin/api.ts) verifica a quais espaços de trabalho cada conta tem acesso antes de consultar os dados.

### Decisões técnicas

| Questão | Implementação | Como verificar |
| --- | --- | --- |
| O que acontece se a resposta se perder após a gravação? | O [SDK](packages/tracker-sdk/index.ts) preserva os identificadores no reenvio. O banco usa esses identificadores para evitar duplicatas. | [Teste de reenvio HTTP](tools/smoke.ts) |
| Quem pode ver o IP completo? | O sistema [cifra os endereços](services/address.ts) e as [políticas do banco](database/migrations/012_access_records.sql) restringem a leitura ao proprietário do espaço. | [Testes de acesso](tests/access.test.ts) |
| Como interpretar dias sem dados? | A [comparação de períodos](services/reports/comparison.ts) sinaliza dias sem dados e omite a variação quando a cobertura é incompleta. As contagens sozinhas não distinguem falta de tráfego de falha na coleta. | [Testes de comparação](tests/comparison.test.ts) |
| Como o coletor trata picos de tráfego? | Valida os lotes, aplica um limite por site e responde com HTTP 429 quando a cota é excedida. | [Teste de carga local](tools/budget-test.ts) |

## Testes

~~~sh
npm run check
npm test
npm run smoke
npx playwright install chromium
npm run test:browser
npm run test:dashboard
~~~

A [integração contínua](.github/workflows/ci.yml) também executa testes em PostgreSQL 17 descartável. O [teste nativo](tools/postgres-test.ts) cria papéis e tabelas. Execute-o apenas em uma instância isolada.

## Conectar um site

Consulte o [guia do SDK](docs/instalacao.md), o [coletor](services/collector/app.ts) e a [API do painel](docs/painel.md). Para [hospedar o 4lytics](docs/configuracao.md), configure seu próprio [banco e a retenção dos dados](docs/banco.md), a autenticação, as conexões dos Workers, as chaves de criptografia e as origens autorizadas. Use os perfis da demonstração apenas na máquina local.

O SDK inicia desativado. A medição de sessões pode incluir o IP completo. Consulte as [regras de coleta e acesso](docs/acessos.md) antes de ativá-la. A localização é aproximada e várias pessoas podem compartilhar o mesmo IP.

[Licença MIT](LICENSE) · [Fontes cartográficas](docs/acessos.md)
