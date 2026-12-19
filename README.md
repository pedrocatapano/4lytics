# 4lytics

**Análise de tráfego e observabilidade web** · [English](README.en.md) · [Configuração própria](docs/configuracao.md)

[![CI](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml/badge.svg)](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml) · [MIT](LICENSE) · TypeScript · React · PostgreSQL · Cloudflare Workers

Uma campanha trouxe mais visitas. Quais páginas ganharam tráfego? Quantas sessões chegaram ao contato? O tempo de carregamento mudou no celular? O 4lytics reúne essas perguntas em um painel com comparações por período, navegação e desempenho do navegador.

![Visão geral do tráfego na demonstração](docs/images/overview.png)

*As capturas usam a loja de demonstração e dados fictícios.*

## Primeira visita local

Use Node.js 24 e npm. O coletor roda na máquina e o PostgreSQL em memória usa PGlite. Não é preciso criar uma conta externa.

~~~sh
git clone https://github.com/pedrocatapano/4lytics.git
cd 4lytics
npm ci
npm start
~~~

1. Abra o [painel vazio](http://127.0.0.1:4174/).
2. Na [página de teste](http://127.0.0.1:4174/visita), autorize a medição e interaja com a página.
3. Atualize o painel e confira a visita em **Sessões e IPs**. Ao reiniciar, o banco local é descartado.

## Demonstração opcional

Execute `npm run demo` e abra a [loja de exemplo](http://127.0.0.1:4175/). Em **Visão geral**, compare períodos completos. Em **Sessões e IPs**, filtre por região. Em **Observabilidade**, compare métricas por dispositivo.

| [Distribuição geográfica](docs/images/geo.png) | [Desempenho](docs/images/performance.png) |
| --- | --- |
| ![Mapa geográfico](docs/images/geo.png) | ![Métricas de desempenho](docs/images/performance.png) |

## Decisões técnicas

- **Reenvio de eventos.** O [SDK](packages/tracker-sdk/index.ts) preserva o identificador do evento quando repete um lote. O [teste HTTP](tools/smoke.ts) verifica se a persistência evita duplicatas.
- **Separação de permissões.** O [coletor](services/collector/app.ts) recebe os lotes. O [painel](services/admin/api.ts) consulta os dados pelo vínculo da conta com o espaço. [Testes de acesso](tests/access.test.ts) verificam a leitura de IP pelo proprietário.
- **Comparação de períodos.** O [relatório](services/reports/comparison.ts) indica lacunas de cobertura para distinguir ausência de tráfego de dias sem medição.
- **Carga.** O [ensaio local](tools/budget-test.ts) reproduz rajadas, rejeições e falha do banco sem enviar tráfego a serviços externos.

## Testes

~~~sh
npm run check
npm test
npm run smoke
npx playwright install chromium
npm run test:browser
npm run test:dashboard
~~~

A [integração contínua](.github/workflows/ci.yml) também executa testes em PostgreSQL 17 descartável. O banco de teste precisa ser isolado.

## Conectar um site

Use [sua infraestrutura](docs/configuracao.md), siga o [guia do SDK](docs/instalacao.md) e confira a [retenção](docs/banco.md). O SDK inicia desativado. A medição de sessões pode incluir IP integral. Consulte as [regras de acesso e localização](docs/acessos.md) antes de ativá-la.

[Licença MIT](LICENSE) · [Fontes cartográficas](docs/acessos.md)
