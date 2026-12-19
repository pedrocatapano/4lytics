# Comparativos e evolução do tráfego

## Como usar

1. Em [Comparativos](http://127.0.0.1:4174/#comparativos), selecione 7, 14, 30 ou 90 dias. A demonstração pode rodar numa porta alternativa com `npm run dashboard:preview -- --port=4179`.
2. Para escolher datas, abra **Personalizar** e informe o início e o fim do intervalo atual. O fim do anterior é opcional. Em branco, a comparação usa os dias imediatamente anteriores. Os dois intervalos têm a mesma duração e não podem se sobrepor.
3. Selecione um cartão para alternar a métrica. A linha verde contínua mostra o período atual e a tracejada mostra o anterior. Passe o cursor pela série ou use as setas após focar o gráfico. As datas no eixo horizontal pertencem ao intervalo atual.
4. Selecione uma linha abaixo do gráfico para analisar uma página, origem ou canal. Os cartões continuam mostrando o site inteiro. A tabela reúne as dimensões dos dois períodos e prioriza as maiores diferenças absolutas. Com histórico incompleto, a ordenação prioriza o total atual.
5. **Exportar CSV** baixa os pares de datas e os valores diários da métrica e do recorte em foco. A média móvel modifica apenas o gráfico. **Atualizar** faz nova consulta. A tela não dispara leituras periódicas.

## O que está sendo comparado

| Indicador | Escopo e data |
|---|---|
| Visualizações | Ocorrências de `page_view` por página, incluindo visualizações sem código, na data UTC do recebimento. |
| Sessões | Sessões recebidas por categoria de origem, na data UTC de início. A medição é opcional. |
| Sessões engajadas | Sessões com pelo menos 10 segundos ativos, duas visualizações ou um clique de contato. A métrica é uma contagem. |
| Cliques de contato | Ocorrências de `contact_clicked` por canal na data UTC do recebimento. A mesma sessão pode gerar vários cliques. |

O padrão usa 14 dias encerrados até ontem em UTC. A visão geral inclui hoje. Os totais das duas telas podem divergir por isso. Uma atualização de sessão posterior à meia-noite pode alterar os indicadores do dia em que ela começou. O gráfico alinha o primeiro dia ao primeiro dia e assim por diante. Para controlar o efeito dos dias da semana, use períodos de semanas inteiras com o mesmo dia inicial da semana.

- **Diferença** é o total atual menos o anterior. **Variação** é essa diferença dividida pelo anterior e multiplicada por 100. De 80 para 100, o resultado é +20 e +25%. De 0 para 20, a diferença é +20 e a taxa fica sem base.
- **Média diária** divide o total pelos dias do intervalo completo. **Pico** usa o maior valor observado e a primeira data em caso de empate positivo.
- **Média móvel** usa o valor de cada dia e os seis anteriores no próprio intervalo. Os seis primeiros dias ficam em branco. A opção aparece se ambas as séries estiverem completas e tiverem mais de sete dias.
- **Lacunas** são tratadas por fluxo. Se houve eventos naquele dia, uma página ou canal ausente tem zero ocorrências registradas. Sem nenhum evento, o dia fica indefinido para visualizações e cliques. A mesma lógica usa o fluxo de sessões para sessões e engajamento. Não é possível distinguir ausência de tráfego de uma falha de coleta apenas pelas contagens.
- **Histórico incompleto** mostra totais observados e cobertura. A diferença e a variação do intervalo ficam ocultas se faltar um dia em qualquer período. O CSV preserva células vazias onde não há dado ou taxa definida. Pausas, consentimento, mudanças de catálogo ou de instrumentação também podem afetar os resultados.

## API e validação

A rota administrativa `GET /api/v1/sites/{id}/comparison?days=14` admite de 1 a 90 dias e os parâmetros opcionais `end` e `previousEnd` em formato AAAA-MM-DD. O dia de referência vem do banco. As duas janelas devem caber nos 364 dias encerrados disponíveis dentro da retenção de 365 datas. A consulta exige associação ao espaço e combina detalhes e agregados numa só instrução, inclusive durante a consolidação. O retorno é agregado e não inclui IDs individuais.

Veja a [consulta](../services/reports/comparison.ts), os [cálculos](../apps/dashboard/trends.ts), os [testes do banco](../tests/comparison.test.ts), os [exemplos numéricos](../tests/trends.test.ts) e os [testes de navegador](../tests/dashboard/comparison.e2e.ts).
