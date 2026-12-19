# Campanhas e aquisição

## Experimentar

Abra [Campanhas](http://127.0.0.1:4174/#campanhas) após executar `npm run dashboard`. Para uma demonstração paralela use `npm run dashboard:preview -- --port=4181` e [a porta 4181](http://127.0.0.1:4181/#campanhas). Na loja sintética, compare as duas origens de `lancamento` e depois agrupe por campanha para conferir a soma. Em **Sem campanha** aparecem as demais sessões, inclusive as de integrações antigas.

1. Entre como proprietário e escolha **Nova campanha**. Cadastre uma combinação de campanha, origem e mídia. Exemplo para uma newsletter de lançamento de inverno
   ```text
   utm_campaign=inverno&utm_source=boletim&utm_medium=email
   ```
2. Escolha uma origem autorizada e um caminho simples como `/produto`. Copie o link. O ícone de corrente na linha da combinação permite repetir a operação ou arquivar a campanha. O caminho fica no navegador. Links com a mesma combinação são somados mesmo quando têm destinos diferentes.
3. Em **Sites → Instalar SDK → Gerar código → Funis e campanhas**, marque **Medir sessões e campanhas após autorização**. Baixe o arquivo e atualize a integração HTML ou React do site de teste. Repita ao mudar o catálogo. O código publicado contém a lista ativa, sem chamada adicional do visitante ao painel.
4. Para conversões, habilite também os [funis](metas.md), implemente os eventos da sequência e confirme o resultado como proprietário. O relatório registra a confirmação na data de entrada da sessão.
5. Abra o link em uma nova página instrumentada, permita a medição e aguarde o envio. No painel, atualize a consulta. A loja de exemplo e seus domínios fictícios ilustram os números. O teste automatizado usa uma página local com a integração gerada para validar o envio real ao coletor descartável.

## Atribuição e privacidade

- O SDK exige `measureVisits: true`, catálogo `campaigns`, consentimento ativo e um evento explícito. No início da primeira sessão ele compara os três valores decodificados na consulta atual. Os nomes são minúsculos e cada parâmetro precisa aparecer exatamente uma vez. Em uma SPA, mudanças posteriores de rota não trocam a campanha.
- Em caso de correspondência exata, a única informação adicional enviada é `visit.campaign`, um UUID público da combinação. O servidor verifica o site e o estado da campanha. A primeira gravação da sessão fixa a atribuição. IDs desconhecidos, arquivados ou de outro site não atribuem campanha. Um ID malformado invalida o lote.
- O SDK ignora outros parâmetros, inclusive `utm_term`, `utm_content` e identificadores de anúncios. Não copia a URL para o lote. Os parâmetros ainda podem aparecer no histórico do navegador e nos registros do site de destino. Use somente códigos públicos e nunca dados pessoais ou segredos.
- A mídia é declarada pelo criador do link. Uma referência de buscador por si só indica **Busca**, sem inferência de tráfego pago ou orgânico. Um link pode ser compartilhado ou alterado. A atribuição não autentica o remetente nem demonstra causalidade.
- Recarga, nova instância e nova autorização podem iniciar uma nova sessão com a consulta então disponível. A renovação automática por inatividade ou duração máxima na mesma instância não herda a campanha. Não há associação entre pessoas, sessões ou dispositivos.

## Como ler os números

| Indicador | Cálculo |
|---|---|
| Sessões | Todas as visitas com medição de sessão no intervalo, com ou sem campanha. |
| Com campanha | Sessões que tiveram uma combinação ativa reconhecida na entrada. |
| Convertidas | Sessões com campanha e ao menos uma conversão confirmada para o filtro de meta. Duas metas confirmadas na mesma sessão contam uma vez em **Todas as metas**. |
| Taxa | Sessões convertidas divididas pelas sessões do grupo. Sem sessões, a taxa fica indefinida. O filtro de meta altera apenas o numerador. |
| Contatos | Sessões com ao menos um clique de contato. |
| Participação por mídia | Sessões da mídia divididas pelo total com campanha. |

O período inclui o dia atual em UTC e é limitado pela retenção do site. O descarte das sessões elimina a atribuição detalhada, inclusive para campanhas arquivadas. Não há atribuição retroativa nem consolidação histórica por campanha. A taxa pode diferir da taxa do funil, que usa apenas sessões que chegaram à primeira etapa.

## Administração

O catálogo aceita até 50 combinações ativas por site. Campanha e origem usam de 1 a 48 caracteres ASCII, começando por letra minúscula, com letras minúsculas, números, hífen e sublinhado. As mídias estão no [contrato](../packages/contracts/campaigns.ts). A combinação é imutável e continua reservada após arquivamento. A criação e o arquivamento exigem propriedade do site e geram auditoria. A leitura requer vínculo com o espaço.

Consulte a [migração 010](../database/migrations/010_campaigns.sql), a [API](../services/admin/campaigns.ts), os [testes de isolamento e conversão](../tests/campaigns.test.ts), a [validação do SDK](../tests/observations.test.ts) e o [fluxo no navegador](../tests/dashboard/campaigns.e2e.ts).
