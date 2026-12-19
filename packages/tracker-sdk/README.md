# SDK de coleta

Módulo TypeScript para uso em navegadores com Fetch, AbortController e `crypto.randomUUID`. O aplicativo é responsável por obter a escolha da pessoa e informar as mudanças de consentimento. O SDK começa desativado a cada criação. Não grava preferências, não observa histórico e não cria identificadores persistentes. Por padrão, só processa os eventos informados pelo aplicativo.

## Instalação guiada

No painel, abra **Sites → Instalar SDK** para baixar `analytics.js` para HTML ou `Analytics.jsx` para React. Cada arquivo contém o SDK e a configuração do site. O campo `tracker.delivery` retorna uma cópia com o recibo e o estado do lote da primeira visualização enquanto o consentimento permanece ativo. Consulte o [guia de instalação](../../docs/instalacao.md) para validar o recebimento pelo banco.

## Campanhas opcionais

Com `measureVisits: true` e uma lista `campaigns` gerada em **Sites → Instalar SDK**, o primeiro evento após o consentimento compara localmente `utm_campaign`, `utm_source` e `utm_medium` com as combinações autorizadas. Somente o UUID da combinação é acrescentado à sessão. Atualize o código publicado ao mudar o catálogo. A atribuição não habilita funis automaticamente. Consulte [Campanhas e aquisição](../../docs/campanhas.md).

## Funis opcionais

Ative `measureVisits: true` e `measureGoals: true` após revisar a finalidade e as permissões. Com consentimento, o SDK delimita lotes por sessão e envia `goals: true` com eventos. `tracker.reportOutcome('trial_started')` substitui a chamada de evento personalizado final e devolve o UUID aceito na fila ou `false`. A confirmação pelo proprietário é uma etapa separada. Consulte [Metas e funis](../../docs/metas.md).

## Integração manual

Exemplo para um cliente de teste com origem cadastrada. Ajuste o caminho de importação no seu projeto. Use uma instância por site e mantenha-a durante a navegação da SPA.

```ts
import { createTracker } from './packages/tracker-sdk/index.ts'

const tracker = createTracker({
  collector: 'http://127.0.0.1:8787',
  siteId: '11111111-1111-4111-8111-111111111111',
})

function onAnalyticsConsent(granted: boolean) {
  tracker.setConsent(granted)
}

function onScreenShown() {
  tracker.track({ type: 'page_view' })
}

function onSectionShown() {
  tracker.track({ type: 'section_view', section: 'pricing' })
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') void tracker.flush()
}

document.addEventListener('visibilitychange', onVisibilityChange)

function dispose() {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  tracker.destroy()
}
```

Ligue as funções aos eventos correspondentes do aplicativo. Só chame `onScreenShown` ao exibir uma tela. Repetir essa chamada cria uma nova visualização. O exemplo de seção exige cadastrar `pricing` no catálogo do site. O site de teste é ilustrativo. Confirme a origem, o ID e o catálogo ativos no coletor.

Também são aceitos `{ type: 'contact_clicked', channel: 'email' }` e `{ type: 'custom', name: 'trial_started' }`. Use nomes fixos do catálogo entre 1 e 48 caracteres, começando por letra minúscula e usando apenas letras minúsculas ASCII, números e sublinhado. Nunca use termos digitados, URLs, IDs de pessoas ou valores sensíveis como nomes. O cliente verifica formato e campos. O servidor verifica o catálogo e pode recusar o lote inteiro.

## Páginas e seções

Cadastre os códigos de página `inicio` e `produto` e a seção `pricing` em **Sites**. Após obter consentimento, chame cada linha no momento da exibição correspondente. Para uma tela com código, substitua a chamada sem código do primeiro exemplo.

```ts
tracker.track({ type: 'page_view', page: 'inicio' })
tracker.track({ type: 'page_view', page: 'produto' })
tracker.track({ type: 'section_view', section: 'pricing' })
```

A mesma instância adiciona `previous` ao mudar de página e `page` à seção. O aplicativo informa somente os campos do exemplo. Uma visualização sem código limpa a referência. Consulte [Páginas e seções](../../docs/paginas.md) para os limites de tempo, recarga e consentimento. Use códigos fixos do catálogo e nunca copie valores de uma URL.

## Navegação por sessão

Com `measureVisits: true` e `measureNavigation: true`, após autorização, a instância mantém um resumo cumulativo por sessão. Use `page_view` ao mudar de página e `section_view` ao mudar a seção predominante. Ao sair dela, use `tracker.leaveSection('pricing')`. Essa chamada encerra apenas a seção correspondente e não cria evento. Uma nova página interrompe a medição da seção anterior. Veja [instrumentação, capacidade e cálculos](../../docs/paginas.md#por-sessão).

## Medição opcional de sessões

Para habilitar, passe `measureVisits: true` nas opções de `createTracker` e mantenha o fluxo de consentimento do exemplo. A observação só começa com o primeiro evento aceito após `setConsent(true)`. A instância lê foco, visibilidade, dimensões da janela, rolagem do documento e origem de referência. A cada mudança relevante pode enviar `visit` junto dos eventos ou em uma atualização com `events: []`. Essas atualizações consomem a cota do site. Consulte [indicadores, limites e campos enviados](../../docs/comportamento.md).

## Extensão opcional de desempenho

Para monitorar o documento, acrescente a extensão à configuração da instância. Exemplo com o coletor da demonstração local e o ID do site autorizado.

```ts
import { createTracker } from './packages/tracker-sdk/index.ts'
import { observePerformance } from './packages/tracker-sdk/performance.ts'

const tracker = createTracker({
  collector: 'http://127.0.0.1:8789',
  siteId: '11111111-1111-4111-8111-111111111111',
  monitor: observePerformance,
})
```

Informe a escolha ao SDK com `tracker.setConsent(granted)`. A medição técnica começa na autorização, mesmo sem um evento manual. A extensão transmite lotes próprios e pode ser combinada com `measureVisits`. Use `tracker.flushPerformance()` para antecipar uma tentativa de envio. Revogar encerra a medição técnica até recarregar. Consulte os [limites, dados e indicadores](../../docs/desempenho.md).

O comando `npm run build:sdk` produz os módulos ESM `dist/tracker.js` e `dist/performance.js`. Quem não usar a extensão pode distribuir somente o primeiro.

## Comportamento

- `collector` é uma origem HTTPS, sem credenciais, caminho, consulta ou fragmento. HTTP local é permitido para localhost, 127.0.0.1 e [::1]. `siteId` é um UUID v4 público. Configuração inválida mantém a coleta desativada.
- `track` retorna `true` quando aceitou o evento na memória. A confirmação de entrega depende da rede e do serviço. O limite por instância com consentimento ativo é de 60 eventos por janela móvel de 60 segundos, com até 60 aguardando na fila.
- Um lote sai ao completar 20 eventos, após 2 segundos ou ao chamar `flush()`. Com permissão ativa, o SDK também tenta enviar a fila ao ocultar a página ou sair dela, mesmo sem medição de sessões. A entrega pode falhar se o navegador for encerrado ou a rede cair. Envios concorrentes são serializados. Não bloqueie a navegação para aguardar a entrega.
- As solicitações usam POST JSON com `keepalive`, sem cookies, referrer ou redirecionamentos. Autorize a origem do coletor em `connect-src` na CSP do aplicativo. Erros 5xx, falhas de rede ou tempo limite de 5 segundos permitem uma repetição após 500 ms com os mesmos IDs. Erros 4xx visíveis são descartados. Se CORS ocultar a resposta, o navegador pode reportar falha de rede.
- `setConsent(false)` esvazia a fila, cancela temporizadores e solicita o aborto da transmissão em andamento. Isso não desfaz gravações já recebidas. `destroy()` também desativa definitivamente a instância.
- O fechamento da página, bloqueadores e indisponibilidade podem causar perdas. A fila é volátil e não há novas tentativas depois de recarregar a página.

## Acessos e encerramento

Com medição de sessões, o coletor configurado pode associar o IP da conexão e a localização aproximada ao acesso. O SDK não precisa conhecer o endereço. A medição de navegação também conta cliques confiáveis após autorização. Use `await tracker.finish()` para enviar a última medição quando a aplicação conhecer o fim da sessão. `setConsent(false)` revoga imediatamente a coleta e descarta a fila. Veja [Acessos e sessões](../../docs/acessos.md).
