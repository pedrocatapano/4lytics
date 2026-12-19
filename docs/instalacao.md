# Instalar e verificar o SDK

## Teste rápido sem um segundo projeto

1. Execute `npm run dashboard` e entre em [Sites](http://127.0.0.1:4174/#sites). Se a porta estiver ocupada, use `npm run dashboard:preview -- --port=4178` e [abra a outra instância](http://127.0.0.1:4178/#sites).
2. Na **Loja de exemplo**, escolha **Instalar SDK**. Revise as origens autorizadas e o endereço do coletor em **Preparar**.
3. Abra **Verificar** e clique em **Testar envio local**. Isso carrega a versão para download do SDK e envia uma visualização sintética. O painel verifica o recibo no banco. O teste aumenta a contagem de visualizações desse site.
4. Para testar outro site no painel, sua configuração deve permitir a origem exata do painel e ter a coleta ativa. O botão só aparece para o proprietário na demonstração. O leitor pode consultar um recibo existente.

O teste local comprova o caminho entre o painel, o coletor e o banco. A confirmação da instalação em outro site exige o recibo gerado naquele site.

## Integrar uma página de desenvolvimento

Em **Sites**, cadastre a origem exata do servidor de teste, por exemplo `http://127.0.0.1:5173`. Protocolo, host e porta precisam coincidir. Um arquivo aberto diretamente por `file://` não tem origem autorizada. Na demonstração, o endereço do coletor é local. Use apenas tráfego sintético no mesmo computador.

Em **Integrar**, selecione HTML ou React e escolha a página inicial. Se o mesmo arquivo iniciar em telas diferentes, ajuste o código por tela ou escolha **Sem código**. Baixe `analytics.js` ou `Analytics.jsx`. O arquivo inclui a configuração e o SDK. **Ver código do arquivo** mostra o mesmo conteúdo disponível para copiar.

Com as opções desmarcadas, a integração envia a primeira visualização após autorização e não cria um registro de sessão com IP no 4lytics. Para medir cliques, tempo ativo e visitas por IP, habilite a navegação por sessão. Funis e campanhas também ativam sessões. Revise as finalidades com o responsável pelo site e conecte a decisão de consentimento antes de testar.

### HTML

Sirva o arquivo JavaScript com o tipo MIME adequado. Se ele estiver na raiz, use `<script type="module" src="/analytics.js"></script>`. Ligue a escolha real de consentimento ao módulo. O exemplo abaixo mostra a ligação em um script do site, com recusa inicial.

```js
let permitido = false
function sincronizar() {
  window.siteAnalytics?.setConsent(permitido)
}
window.addEventListener('analytics-ready', sincronizar)
function aoMudarPermissao(escolha) {
  permitido = escolha === true
  sincronizar()
}
```

Chame `aoMudarPermissao` ao recuperar a escolha atual e em cada alteração, inclusive na revogação. A função funciona antes e depois do carregamento do módulo.

### React e Next.js

Salve o componente gerado como `Analytics.jsx`, importe-o no layout e renderize `<Analytics granted={permitido} />` uma única vez. O componente usa `useEffect` no cliente e aguarda autorização explícita antes de iniciar o SDK incluído no arquivo. A desmontagem ou a retirada da permissão destrói a instância. O teste automatizado usa React em um navegador. A integração específica de um aplicativo Next.js ainda requer validação nesse aplicativo.

Nos dois exemplos, a primeira visualização é automática ao autorizar. Em uma SPA, use `window.siteAnalytics?.track({ type: 'page_view', page: 'produto' })` nas próximas telas, após a inicialização e com códigos cadastrados. Evite duplicar a primeira chamada. Veja [páginas e seções](paginas.md) e o [contrato do SDK](../packages/tracker-sdk/README.md).

### Configuração do ambiente

- Ao mudar o SDK ou as opções, baixe o arquivo configurado novamente e atualize o site. Preserve a ligação com o consentimento e as rotas. O build do painel também mantém `dist/web/sdk/v1/tracker.js` para a demonstração e integrações manuais.
- Para o Worker administrativo remoto, informe `PUBLIC_COLLECTOR_ORIGIN` com a origem HTTPS pública do coletor, sem caminho, barra final, parâmetros ou credenciais. Sem esse valor o painel desabilita a geração de código. O vínculo privado `COLLECTOR` continua separado e atende à verificação de saúde.
- Em **Funis e campanhas**, selecione apenas o necessário. O arquivo inclui a origem pública, o ID público do site, o código de página opcional e, se marcadas, as opções de [sessões e funis](metas.md) e [campanhas UTM](campanhas.md). A medição de campanhas inclui sessões. Para contar conversões, habilite também os funis. Gere o código novamente após mudanças no catálogo de campanhas.
- Para estimar entradas, saídas e tempo ativo, marque **Medir navegação por sessão após autorização**. Selecione o código inicial e instrumente cada mudança de página e de seção. Siga o [exemplo de navegação](paginas.md#por-sessão) para encerrar a seção predominante. Os funis podem ser habilitados separadamente. Nunca coloque credenciais administrativas no site.
- Em páginas com CSP, permita os módulos do próprio site em `script-src` e a origem do coletor em `connect-src`.

## Verificação por recibo

Após autorizar a coleta no site de teste, consulte `window.siteAnalytics?.delivery` no console do navegador. Copie apenas o campo `receipt` e cole em **Verificar → Recibo da visualização**. Valide em até 15 minutos após a gravação.

| Estado do SDK | Interpretação |
|---|---|
| Ausente | Ainda não há visualização aceita pela instância atual. Confira arquivos, consentimento e chamada de rastreamento. |
| `queued` | Aguarda o envio ou a resposta. O agrupamento usual leva até dois segundos. Ao ocultar ou sair da página, o SDK tenta enviar o lote pendente antes desse prazo. |
| `accepted` | O coletor respondeu HTTP 200. Confirme o evento no banco com o recibo. |
| `limited` | O coletor respondeu HTTP 429. Aguarde a próxima janela. |
| `rejected` | Houve outra resposta 4xx visível. Revise as dimensões autorizadas e o lote. |
| `unknown` | A entrega não pôde ser confirmada. Revise rede, CSP, origem e saúde do coletor. O navegador pode ocultar uma recusa de origem. Verifique o recibo antes de repetir o teste. |

O recibo reutiliza o UUID da primeira visualização aceita pelo SDK no período de consentimento. Não há gravação adicional, cookie ou identificador de visitante. A revogação descarta o recibo em memória e não apaga eventos já recebidos. A retenção normal dos eventos continua valendo.

O painel envia `POST /api/v1/sites/{id}/installation` com `{}` ou `{ "receipt": "UUID" }`. A leitura exige acesso ao espaço, usa as políticas de isolamento do banco e não devolve IDs de eventos. `latest` é o horário do evento mais recente de qualquer tipo nas últimas 24 horas. `matched` fica nulo quando nenhum recibo foi consultado. A confirmação exige o mesmo site, UUID, tipo `page_view` e prazo de 15 minutos. Um recibo vencido produz o mesmo resultado que um recibo ausente.

Atividade recente pode vir de outro cliente ou de dados sintéticos. Um recibo válido confirma uma gravação específica. Ele não autentica o domínio nem comprova que todas as rotas estão instrumentadas.

Antes de habilitar qualquer opção de sessão, verifique o [registro de acesso](acessos.md). Com o coletor configurado, o endereço completo e a localização aproximada disponível ficam associados à sessão. Não envie endereços pelo SDK.
