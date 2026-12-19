# Comportamento das sessões

## Teste local

1. Execute `npm run dashboard` e abra [o painel](http://127.0.0.1:4174) como proprietário. A segunda instância opcional usa `npm run dashboard:preview` e [a porta 4175](http://127.0.0.1:4175).
2. Selecione a loja de exemplo e **Comportamento**. Confira a contagem de sessões sem filtros de origem ou faixa de tela. Os dados iniciais são sintéticos.
3. Em **Teste local do SDK**, marque **Permitir medição nesta aba** e pressione **Simular visualização**. A primeira entrega bem-sucedida acrescenta uma sessão. Pressione novamente para registrar a segunda visualização nessa sessão. Consulte o resumo para conferir os eventos.
4. Para acompanhar a atividade, permaneça em Comportamento, role o documento e ative a atualização a cada 30 segundos. A leitura do painel e a transmissão do SDK têm temporizadores independentes. Desmarque a permissão para interromper a medição. Sair da tela também encerra o teste.

## O que entra nas contas

A medição é opcional. Quando habilitada, o [SDK](../packages/tracker-sdk/README.md) começa no primeiro evento autorizado. O identificador aleatório existe só na memória da instância no navegador. Outra aba, uma recarga completa ou uma nova permissão depois de revogar iniciam outra sessão no primeiro evento. Após 30 minutos de inatividade ou 24 horas de duração, uma nova interação em primeiro plano abre outra sessão. Uma mesma pessoa pode gerar várias sessões.

O banco atribui a sessão inteira ao dia UTC do primeiro recebimento. Os eventos usam seus próprios horários de recebimento. Uma sessão que atravessa a meia-noite pode, portanto, ter eventos em dias diferentes. Os filtros selecionam os grupos antes do cálculo.

| Indicador | Cálculo |
|---|---|
| Sessões | Total de sessões recebidas no período e no recorte escolhido. |
| Tempo ativo médio | Soma dos segundos ativos informados dividida pelas sessões. O SDK estima atividade com a janela visível e em foco, até 30 segundos depois da última interação ou retorno ao primeiro plano. |
| Engajamento | Parcela de sessões com pelo menos 10 segundos ativos, duas visualizações ou um clique de contato. Basta uma dessas condições. |
| Intenção de contato | Parcela de sessões com pelo menos um evento `contact_clicked`. O clique não confirma o envio de mensagem. |
| Alcance da rolagem | Parcela das sessões com área rolável medida que chegou a cada marco. A distância de rolagem possível é a altura do documento menos a altura da janela. Contêineres internos não são medidos. |

Sem sessões elegíveis, o percentual correspondente fica indefinido. A largura inicial em pixels CSS define a categoria de tela. Abaixo de 768 é celular, de 768 a 1023 é tablet e a partir de 1024 é computador. Essa classificação é aproximada.

## Dados e limites

O objeto `visit` contém `id` (UUID v4), `device`, `source`, `views`, `active` em segundos, `contact` booleano e `depth` com o maior marco alcançado (0, 25, 50, 75, 90 ou 100). O valor nulo indica ausência de medição de área rolável. A categoria de origem é calculada localmente a partir do domínio de referência. Pode ser direta, interna, busca, rede social, GitHub, LinkedIn ou outra referência. O navegador pode ocultar a referência e produzir uma classificação direta. Uma sessão retomada com novo ID na mesma instância é classificada como interna.

A carga de medição não inclui URL de referência, texto digitado ou coordenadas. O coletor mantém a origem e a faixa de tela iniciais, os maiores valores acumulados e a indicação de contato se alguma atualização a informou. A [retenção](banco.md) preserva os totais diários sem o ID. O painel só recebe grupos agregados.

Ao perder o foco, ocultar ou fechar a página, o SDK tenta enviar as alterações pendentes. Interrupções e bloqueios podem reduzir as contagens. Os valores são informados pelo cliente e podem divergir dos eventos recebidos. A medição não permite estimar visitantes únicos, atenção contínua ou conversões confirmadas.
