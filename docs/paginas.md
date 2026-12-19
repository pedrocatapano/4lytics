# Páginas e seções

## Testar no painel local

1. Abra **Páginas e seções** na loja de exemplo e escolha um período de 7, 14, 30 ou 90 dias UTC, incluindo hoje.
2. Selecione `produto` no ranking ou em **Explorar página**. Veja as seções dessa página e os caminhos que chegam a ela ou partem dela. Clique em outro código para mudar o foco. **Limpar filtro** volta ao conjunto do site.
3. Como proprietário local, clique em **Simular navegação**. O botão usa o SDK e o coletor da demonstração. Na loja original, uma gravação bem-sucedida acrescenta duas visualizações, uma transição de `inicio` para `produto` e uma exibição de `pricing` em `produto`. Confira a leitura atualizada. A conclusão da tentativa de envio por si só não confirma a gravação.
4. Para outros sites, use **Sites** para cadastrar códigos e origens. O botão só está disponível na demonstração para um site ativo que autorize a origem local do painel. A simulação adapta os exemplos ao catálogo. O perfil de leitura pode consultar os resultados.

## Como ler

| Medida | Cálculo |
|---|---|
| Visualizações | Todos os eventos `page_view`, inclusive os sem código. Cada participação do ranking usa esse total. |
| Páginas vistas | Quantidade de códigos de página distintos com visualização no período. A cobertura é a fração das visualizações com código. |
| Exibições de seção | Ocorrências de `section_view`. A lista mostra a participação de cada seção nas exibições do recorte. Sem filtro, inclui exibições sem contexto. |
| Transições | Visualizações com dois códigos de página diferentes. O destino determina a data de recebimento. Cada par ordenado distinto é um caminho. |

Os cartões e o ranking cobrem o site todo. O filtro de página afeta as listas de seções e caminhos. Se a página recebeu 20 transições, das quais 5 vieram de `inicio`, a participação de `inicio` nas anteriores é 25%. As seguintes têm outro denominador, o total de transições que partiram da página selecionada. A lista geral usa todas as transições do período.

## Instrumentação e limites

Depois do consentimento, o aplicativo informa códigos fixos ao [SDK](../packages/tracker-sdk/README.md) ao exibir uma tela ou seção. Mantenha a instância durante a navegação da SPA. Cadastre categorias como `produto` em vez de criar um código por pessoa, compra ou item. Não envie URLs, títulos, parâmetros, fragmentos, dados de formulários ou identificadores pessoais.

A instância guarda a última página em memória. Uma segunda visualização do mesmo código conta de novo e não cria transição. O contexto termina com uma visualização sem código, revogação, destruição da instância, recarga completa ou 30 minutos sem eventos aceitos pelo SDK. Esse limite independe do cálculo das [sessões](comportamento.md). Sites com recarga completa ainda podem medir cada página e suas seções.

Uma transição descreve a sequência declarada pelo cliente. Falhas de transmissão, mudanças no catálogo e telas sem instrumentação podem causar lacunas. O servidor não reconstrói trajetórias individuais nem confirma que ambas as visualizações chegaram. A falta de um caminho não comprova entrada ou saída do site.

## Contrato e histórico

A [migração 008](../database/migrations/008_navigation.sql) preserva a coleta anterior. Um código enviado precisa estar ativo para o tipo e o site. Um código desconhecido invalida o lote inteiro. Desativar um código mantém o histórico.

O endpoint `GET /api/v1/sites/{id}/navigation?days=14` exige associação ao espaço. A resposta traz site, período e grupos com tipo, dimensão, contexto e total. Para visualizações, a dimensão é a página de destino e o contexto é a anterior. Para seções, a dimensão é a seção e o contexto é a página em exibição. A consulta soma eventos recentes e contagens consolidadas sem expor IDs de eventos. Os pares ocupam espaço conforme a quantidade de combinações observadas.

## Por sessão

Na aba [Por sessão](http://127.0.0.1:4174/#jornada), a cobertura corresponde às sessões medidas dentre as sessões com visualizações. Os períodos consideram o dia de início UTC e o limite de retenção. Selecione uma página para examinar as seções e a última página de sessões com metas iniciadas.

- Entrada e saída usam respectivamente a primeira e a última visualização informadas. A visualização sem código conta como desconhecida. O fim pode ser observado ou estimado conforme [Sessões e IPs](acessos.md).
- A taxa de saída divide as saídas pelas sessões encerradas que passaram pela página. **Uma tela** corresponde às entradas encerradas que tiveram exatamente uma visualização, divididas pelas entradas encerradas daquela página.
- Para tempo ativo, ative `measureVisits` e `measureNavigation`. Após consentimento, informe `tracker.track({type:'page_view',page:'inicio'})` e `tracker.track({type:'section_view',section:'projetos'})` com códigos autorizados. Quando a seção sair de vista, chame `tracker.leaveSection('projetos')`. Informar outra seção transfere a contagem. Mudar de página encerra a seção anterior.
- A média usa a soma dos segundos inteiros por código dividida pelas sessões que o informaram. O tempo considera foco e até 30 segundos depois da última interação. Não representa uma medida direta de atenção. O SDK limita o resumo a 50 páginas e 24 pares de página e seção e sinaliza o excesso.
- O possível abandono usa apenas sessões com funil iniciado e 24 horas transcorridas. Agrupa pela última página e considera perda quando nenhuma meta teve resultado informado. Resultados sem confirmação aparecem separados. Não há inferência causal.

A API de navegação inclui estes agregados com `journey=1`. As revisões mais antigas do resumo não substituem as mais novas. O resumo expira com a sessão e não integra os totais de longo prazo.
