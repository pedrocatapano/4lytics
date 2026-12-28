# Infraestrutura

## Teste local

Execute `npm run dashboard` e abra [Infraestrutura](http://127.0.0.1:4174/#infraestrutura). Para manter outra versão em execução nas portas 4174 ou 4175, use `npm run dashboard:preview -- --alternate` e abra a [instância alternativa](http://127.0.0.1:4176/#infraestrutura). O coletor alternativo usa 8790. Cada processo tem um banco PGlite próprio em memória. Os dados iniciais são sintéticos. Os tempos e os estados dos serviços são medidos no ambiente local.

1. Entre como proprietário ou leitor, selecione o site e abra **Infraestrutura**.
2. Use **Atualizar** para repetir as verificações. Selecione um intervalo de 30 segundos, 1 ou 2 minutos para atualizar enquanto a aba estiver visível. O modo inicial é manual.
3. Selecione uma coluna do histórico com o teclado, o mouse ou o toque para rever a leitura de um horário.
4. Use **Recalcular** para obter outra estimativa de armazenamento. O cálculo ocorre ao abrir a tela, trocar de site ou solicitá-lo. A atualização automática dos serviços não dispara a contagem de linhas.

## Escopo e interpretação

| Serviço | O que é medido | Limite |
|---|---|---|
| API administrativa | Tempo no navegador para preparar e concluir a chamada autenticada a `/api/v1/health`, incluindo a leitura da resposta | Depende da rede, do cliente e da autenticação. A rota não consulta o banco. |
| Banco de dados | Tempo no servidor para abrir a transação de leitura, aplicar o papel, consultar o site com a identidade atual e concluir a transação | Uma falha pode envolver conexão, permissões ou consulta. A verificação não grava dados. |
| Coletor | Tempo da chamada do servidor administrativo a `GET /health` do coletor, incluindo a validação da resposta | O processo deve responder HTTP 200 e indicar `alive` em até dois segundos. Essa verificação não testa ingestão, CORS ou gravação. |

As verificações acompanham a plataforma, sem acessar as páginas de terceiros cadastradas. O painel mantém até 30 leituras em memória. Trocar de site, sair da tela ou recarregar descarta o histórico. O horário mostrado é local. A mediana e o percentil 95 discreto consideram apenas respostas bem-sucedidas da API. O navegador impõe um limite de dez segundos às requisições de cada rodada. A seleção de um intervalo inicia uma nova leitura. Uma rodada automática não inicia enquanto a anterior estiver pendente.

A contagem de sucessos inclui no denominador as verificações que falharam ou excederam o tempo. Uma leitura desconhecida ou sem configuração fica de fora. Sem confirmação do vínculo com o site, a API não consulta o coletor. Sem a resposta da rota de diagnóstico, o navegador indica ausência de leitura para as dependências. A própria abertura do painel exige que o contexto da conta possa ser carregado. Para medir disponibilidade contínua e detectar uma falha que impeça a abertura, seria necessário um observador independente.

## Espaço ocupado

A API executa a consulta de armazenamento com o papel administrativo, a identidade da sessão e as políticas por linha do banco. Os oito grupos abrangem detalhes e totais diários de eventos, detalhes e totais diários de sessões, amostras de desempenho, metas, progresso dos funis e catálogo de campanhas. O proprietário também vê um nono grupo com o tamanho dos registros de acesso cifrados. Um registro diário pode representar muitos eventos. A quantidade de eventos soma os detalhes e os totais consolidados disponíveis, inclusive os históricos.

A estimativa soma `pg_column_size` das linhas visíveis. Índices, espaço livre, sobrecarga física das páginas, catálogos, configuração e auditoria ficam de fora. Use a estimativa para comparar categorias do site. O valor de disco e a franquia do provedor precisam de verificação separada.

A leitura considera até 50.000 linhas por tabela. Ao atingir esse limite, o painel mostra a leitura como parcial e indica os mínimos observados. Não extrapola o restante da tabela. A contagem de detalhes vencidos inclui eventos, sessões e amostras cuja idade supera a retenção do site. A rotina de [manutenção](banco.md) é responsável por efetuar os descartes. Consultar o relatório não dispara a manutenção.

## Operação e custos

Cada rodada solicita duas rotas autenticadas do painel, uma transação curta e, quando autorizada e configurada, uma chamada ao coletor. No intervalo de 30 segundos, uma aba continuamente visível faz cerca de 120 rodadas por hora, além das leituras manuais e de retomada. O cálculo de armazenamento é uma solicitação separada. Antes de usar com tráfego real, medir o custo e limitar consultas de diagnóstico por conta e por ambiente.

Na demonstração, o servidor usa um destino fixo em loopback. No Worker administrativo, a integração opcional usa um vínculo de serviço chamado `COLLECTOR` para o Worker de coleta. Sem esse vínculo, o painel informa a ausência de configuração. A URL interna não é fornecida pelo navegador. O projeto está publicado, mas este repositório não registra se o vínculo `COLLECTOR` está configurado no ambiente hospedado. Os testes automatizados cobrem essa consulta apenas fora dele.
