# Metas, funis e confirmação de resultados

## Explorar a demonstração

1. Execute `npm run dashboard` e abra [Metas e funis](http://127.0.0.1:4174/#metas). Para abrir outra instância, use `npm run dashboard:preview -- --port=4180` e [a porta 4180](http://127.0.0.1:4180/#metas).
2. Na loja sintética, selecione **Início do período de teste**. Observe entradas, resultados informados e conversões confirmadas. Alterne a distribuição entre origem e dispositivo.
3. Como proprietário, escolha **Simular funil**. O SDK registra eventos reais de uma sessão de teste na base descartável. Confira o aumento de uma entrada e de um resultado informado. O total confirmado deve permanecer igual.
4. Marque a verificação do teste e use **Confirmar conversão**. O resultado já informado passa a contar como confirmado. Uma repetição do mesmo recibo para a mesma meta não cria outra conversão.

O simulador está disponível apenas na demonstração local, com a origem do painel permitida, coleta ativa e catálogo compatível. O envio afeta outros relatórios da mesma instância. A carga inicial traz exemplos agregados e sessões fictícias, sem exigir reconstrução de eventos antigos.

## Definir uma meta

Em **Sites**, cadastre os códigos permitidos, inclusive um evento personalizado de resultado. Em **Metas e funis**, selecione **Nova meta** e ordene de duas a cinco etapas diferentes. A última é sempre um evento personalizado. Um clique de contato pode ser uma etapa intermediária.

Cada site permite até dez metas ativas com nomes distintos. As etapas permanecem fixas. Arquivar interrompe o avanço e preserva o histórico durante a retenção. Para medir um caminho diferente, cadastre outra meta. Desativar um código no catálogo interrompe o recebimento daquela etapa.

## Integrar o SDK

No [assistente](instalacao.md), abra **Gerar código → Funis e campanhas**, marque **Medir sessões e funis após autorização** e atualize o código de integração do site. Em uma instalação manual, habilite as duas opções abaixo. Por padrão elas ficam desativadas. A aplicação controla o consentimento.

```ts
const tracker = createTracker({ collector, siteId, measureVisits: true, measureGoals: true })
tracker.setConsent(consentimentoAtual)

// Em momentos distintos da mesma sessão
tracker.track({ type: 'page_view', page: 'produto' })
tracker.track({ type: 'section_view', section: 'pricing' })
const recibo = tracker.reportOutcome('trial_started')
```

Chame cada linha quando a ação correspondente ocorrer. Use `reportOutcome` apenas uma vez por resultado, em vez de emitir também um segundo evento personalizado. Essa função retorna o UUID do evento aceito na fila ou `false` se a coleta não estiver disponível. O UUID por si só não comprova entrega. O evento personalizado enviado por `track` também pode concluir a sequência, mas esse método retorna apenas um booleano.

Vincule o recibo à operação correspondente no sistema de origem para que o proprietário possa conferir o resultado. O painel não lista recibos nem IDs de sessões. O recibo de instalação da primeira página tem outra finalidade. Nunca envie ao coletor dados de clientes, identificadores de pedidos, mensagens ou conteúdo de formulários.

## Contagem

- **Entrada** é a primeira etapa registrada na sessão para aquela meta. A janela termina no máximo 24 horas após o início da sessão. A sessão também pode mudar por inatividade, recarga ou revogação. Veja [comportamento](comportamento.md).
- O banco considera apenas eventos novos, pela ordem de recebimento dos lotes e pela posição dentro do lote. Um evento fora de sequência não é reaproveitado. Etapas repetidas e eventos sem relação não desfazem o progresso. Não há reconstrução retroativa a partir das contagens diárias.
- **Progresso** é o número de sessões que alcançaram a etapa ou avançaram além dela, dividido pelas entradas.
- **Sem avanço em 24 h** conta sessões cuja última etapa registrada é aquela e cuja janela máxima terminou. É uma indicação de possível abandono. Sessões mais recentes permanecem em aberto, mesmo se a pessoa já saiu. Perdas de transmissão e problemas de configuração afetam o indicador.
- **Resultado informado** é uma sessão que alcançou o evento final na ordem prevista. Só o primeiro resultado válido por meta e sessão gera o recibo que pode ser confirmado.
- **Conversão confirmada** exige a validação do resultado por um proprietário autenticado. A verificação é manual. Ainda não há confirmação automática pelo servidor do negócio, conciliação de transações, estorno ou tratamento de fraude entre sessões.
- **Taxa de conversão** é o número de sessões confirmadas dividido pelas entradas. Sem entradas, a taxa fica indefinida. A distribuição por origem ou dispositivo usa como denominador as entradas do próprio grupo.
- Os períodos incluem hoje em UTC e usam o início da sessão. Uma confirmação posterior pode alterar um período anterior. O filtro respeita os dias de retenção do site. O descarte da sessão elimina o progresso e o recibo. Não há consolidação de longo prazo dos funis nesta versão.

## Implementação e validação

A [migração 009](../database/migrations/009_goals.sql) guarda a configuração por site e um único estado de progresso por meta e sessão. A tabela de eventos continua sem chave de sessão. O coletor recebe `goals: true` somente em lotes com sessão e eventos. Ele não pode confirmar resultados. A [API administrativa](../services/admin/goals.ts) verifica o acesso ao site e audita criação, arquivamento e confirmação. As consultas devolvem grupos agregados.

Os testes cobrem [ordem, deduplicação, janela, retenção e autorização](../tests/goals.test.ts), [troca de sessão no SDK](../tests/observations.test.ts) e [fluxo do painel](../tests/dashboard/goals.e2e.ts). Antes de publicar, medir o custo de consultas e gravações sob carga e validar a migração em banco persistente de teste.
