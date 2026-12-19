# Desempenho no navegador

## Teste sem conta externa

Com Node.js 24, execute `npm run dashboard:preview` e abra [Desempenho](http://127.0.0.1:4175/#desempenho). O comando normal `npm run dashboard` usa a porta 4174. Se aparecer a tela de entrada, escolha o perfil de proprietário da demonstração.

1. Selecione um dos três indicadores e compare o indicador por data UTC e faixa de tela. A loja de exemplo começa com dados sintéticos. Sites novos começam vazios.
2. Para testar a extensão na própria loja local, selecione todos os dispositivos e anote o número de documentos. Marque **Permitir medição técnica**. Isso permite enviar medidas desta aba ao coletor de demonstração. Aguarde alguns segundos ou pressione **Enviar leitura**.
3. Confira a diferença no total. Atualizações de uma mesma página substituem a medição anterior. Escolha **Atualizar** caso a leitura tenha ocorrido antes da gravação.
4. Desmarque a permissão para interromper o teste. Sair da tela também o encerra. Recarregue para testar novamente. O banco em memória é descartado ao reiniciar o processo local.

## Leitura dos indicadores

Um documento corresponde a um carregamento monitorado com um ID aleatório na memória. Uma troca de rota dentro de uma SPA não cria uma medição nova. A data é a do primeiro recebimento pelo banco. Um documento pode ter várias revisões à medida que novas interações mudam os valores. O coletor aceita apenas revisões mais recentes para o mesmo site e ID.

O percentil 75 é o primeiro valor em ordem crescente que cobre pelo menos 75% da amostra. O resumo usa os documentos do período e a série repete o cálculo por dia. Cada indicador ignora as medidas ausentes e informa o número de valores válidos. O valor zero entra na conta. O gráfico deixa dias sem dados em branco.

| Indicador | Interpretação | Referência do painel |
|---|---|---|
| LCP | Tempo para exibir o maior conteúdo visível | Até 2,5 segundos |
| INP | Atraso de resposta visual às interações | Até 200 milissegundos |
| CLS | Instabilidade visual acumulada | Até 0,1 |
| FCP | Tempo para o primeiro conteúdo visível | p75 |
| TTFB | Tempo até o primeiro byte da navegação | p75 |
| Carregamento | Tempo desde a origem da navegação até o fim do evento load | p75 |

As três metas seguem a [referência de Core Web Vitals](https://web.dev/articles/vitals). A integração usa a biblioteca [web-vitals](https://github.com/GoogleChrome/web-vitals). Um documento sem interação elegível pode não ter INP. Ausência de suporte, carregamento em segundo plano, bloqueios, amostras pequenas e encerramento da página afetam a interpretação. Os valores podem ser parciais enquanto a página estiver aberta. As categorias de dispositivo usam a largura inicial em pixels CSS, com cortes em 768 e 1024.

A média de recursos divide a soma das durações pela quantidade de entradas observadas. Recursos podem carregar em paralelo. A extensão exclui o próprio endpoint de coleta. Tarefas longas contam entradas do tipo `longtask` e mostram a quantidade de documentos que suportaram a medição.

A taxa de erro divide documentos com pelo menos uma ocorrência por documentos medidos. Os contadores de JavaScript, rejeições sem tratamento e falhas de recursos somam ocorrências. Uma página com três erros entra uma única vez no numerador. Estes sinais não medem a disponibilidade da API, códigos HTTP do site, latência do servidor ou saúde do banco.

## Dados, consentimento e custo

A extensão só é ativada pela [integração explícita no SDK](../packages/tracker-sdk/README.md) com consentimento. Depois da permissão, as APIs de desempenho podem disponibilizar entradas anteriores da mesma navegação. As contagens de falhas começam na ativação. O SDK descarta mensagens, motivos de rejeição, URLs de recursos, pilhas e seletores. O navegador fornece a origem HTTP usada para autorização.

A revogação desconecta os observadores próprios, interrompe a transmissão e desliga o repasse das medidas da biblioteca. A biblioteca pode manter observadores internos até o descarte do documento. A extensão aceita uma ativação por documento para evitar reaproveitar medições após revogação. O evento pagehide encerra essa medição, inclusive ao restaurar depois a página pelo cache de navegação.

O SDK tenta enviar a primeira leitura após três segundos. Mudanças posteriores são agrupadas, em geral com intervalo mínimo de 30 segundos entre envios automáticos. Ocultar a página, sair ou solicitar leitura manual pode antecipar um envio. A cota de lotes é compartilhada com sessões e eventos. A retenção dos detalhes do site limita a janela do relatório. Não há histórico técnico consolidado após o descarte. Medir o custo da ordenação dos percentis e o volume de requisições antes de habilitar em tráfego real.

O POST de telemetria usa `events: []` e um objeto `technical`, sem `visit`. As durações são inteiros em milissegundos e o CLS é inteiro em milésimos. O contrato restringe os campos e os limites em [events.ts](../packages/contracts/events.ts). A resposta de sucesso contém zero eventos inseridos e zero duplicados porque a gravação atualiza uma amostra técnica. A API administrativa devolve totais e séries, sem os IDs de documento.
