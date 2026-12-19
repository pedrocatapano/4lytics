# 4lytics · Painel administrativo

## Navegação

| Menu | Conteúdo |
| --- | --- |
| Visão geral | Série diária, páginas e origens no mesmo período. Comparativos e campanhas abrem abaixo da tabela. Na tabela do resumo, alterne entre **Ranking** e **Eventos** para consultar totais ou registros diários. |
| [Sessões e IPs](acessos.md) | Área exclusiva do proprietário. Clique na linha para ver horários, cliques, navegação e histórico do IP. Use **Atualizar** para buscar novos registros. |
| Comportamento | Sessões, tempo ativo, rolagem, páginas, seções, caminhos e funis. |
| Observabilidade | Selecione o dispositivo e o indicador para comparar a série diária com a meta. Os erros e a atividade do navegador aparecem ao lado. A infraestrutura fica abaixo. |
| Sites | Filtre por estado da coleta ou busque por nome, origem ou ID. Clique no nome do site para conferir as origens e dimensões autorizadas. **Ver métricas** troca o site em análise. |

## Ambiente local

Para começar sem registros de exemplo, execute `npm run dashboard:preview -- --empty --port=4182`. Abra [Sessões e IPs](http://127.0.0.1:4182/#acessos) e siga o [roteiro da visita local](acessos.md).

### Demonstração com dados de exemplo

Execute `npm run dashboard` com Node.js 24 e abra [o painel](http://127.0.0.1:4174). O servidor de desenvolvimento inicia o painel e um coletor na porta 8788. Usa uma instância PGlite descartável e um espaço próprio. Reiniciar apaga as alterações. O laboratório das portas 4173 e 8787 é independente.

O primeiro acesso entra no perfil de proprietário da demonstração. Use **Sair** para experimentar o perfil de leitor. A sessão de teste expira em 30 minutos e usa um cookie HttpOnly restrito a /api com SameSite Strict. O marcador local demo-entered evita nova entrada automática após sair. A conta local pode ser escolhida livremente e só existe no processo de desenvolvimento.

A loja inicial tem 180 dias encerrados de eventos e sessões sintéticos, além do dia atual. Os demais sites começam vazios. Para testar a escrita, crie um site com uma origem de desenvolvimento, autorize as dimensões, ative a coleta e configure o [SDK](../packages/tracker-sdk/README.md) com o ID exibido em Sites e o coletor local. Use exclusivamente eventos sintéticos. A loja de demonstração já autoriza o próprio painel para o [teste local do SDK](comportamento.md). Um site pausado mantém o histórico e recusa novos lotes.

O [assistente de instalação](instalacao.md) em **Sites** gera um arquivo para HTML (`analytics.js`) ou React (`Analytics.jsx`) com o SDK v1 incluído. Para gerar código no ambiente remoto, configure `PUBLIC_COLLECTOR_ORIGIN` com a origem HTTPS do coletor.

## Dados do painel

No resumo da visão geral, o período inclui o dia UTC em andamento. O gráfico soma as ocorrências confirmadas de cada tipo por data de recebimento. A soma dos quatro tipos compõe o total. O percentual usa esse total antes do filtro de tipo e arredonda a uma casa decimal. O arquivo CSV lista dia UTC, tipo, dimensão e total dentro do filtro e inclui a identificação do ambiente. A exportação abrange todas as páginas do filtro. Na visão geral, o botão da métrica seleciona a série do gráfico. Clique em uma dimensão na tabela para ver apenas a evolução dela, com média diária e pico no período. Remova a seleção no cabeçalho do gráfico para voltar ao tipo inteiro. A seleção do gráfico não altera a tabela, as distribuições nem o CSV.

Um dia sem nenhum evento aparece como lacuna no gráfico. Um dia com outros eventos e nenhuma ocorrência do tipo escolhido aparece como zero. A média diária exige dados em todos os dias do período. Quando há lacunas, o painel informa quantos dias têm registros. Uma lacuna pode indicar ausência de tráfego, coleta pausada ou instalação recente.

O período inicial é de 14 dias, respeitando a retenção de cada relatório. Sessões e IPs usa uma janela móvel em horas. Os relatórios por data incluem hoje em UTC, exceto Comparativos, que usa dias encerrados. Os filtros de campanhas, metas e comparativos são independentes. Na barra de atualização dos relatórios, selecione 30 segundos, 1 ou 2 minutos para repetir a consulta. O modo inicial é manual e a leitura periódica pausa com a aba oculta.

[Comparativos](comparativos.md) usa somente dias encerrados e atualização manual. A série preserva lacunas quando falta todo o fluxo de eventos ou de sessões em um dia. O CSV mantém as duas janelas e o recorte ativo.

## Ambiente autenticado

O [ambiente hospedado](configuracao.md) serve o build React/Vite e a API na mesma origem pelo [Worker administrativo](../services/admin/worker.ts). As sessões sintéticas pertencem apenas à demonstração local.

- Configurar SUPABASE_URL com a origem HTTPS do projeto e SUPABASE_PUBLISHABLE_KEY com a chave publicável. O browser recebe somente esses parâmetros públicos. Nunca configurar uma chave secreta no front-end.
- Desativar o cadastro público e provisionar a conta confirmada no Supabase. No primeiro acesso, cadastrar o autenticador pelo QR code e confirmar com um código TOTP. A API exige segundo fator para liberar o painel. A recuperação continua a cargo do provedor.
- O cliente mantém a sessão do Supabase em memória. Recarregar exige nova entrada. Sair encerra a sessão local. A validação por assinatura permite que um token de acesso já emitido permaneça válido até expirar. Para revogação imediata, será necessária uma checagem adicional de sessão.
- A API verifica assinatura assimétrica ES256 ou RS256 pelo [JWKS do projeto](https://supabase.com/docs/guides/auth/jwts), emissor, audiência, validade, sujeito UUID e [nível aal2](https://supabase.com/docs/guides/auth/auth-mfa). Não aceita usuários anônimos. Atribuir o UUID do usuário em analytics.memberships por administração restrita do banco. O papel de cada membro vem da associação e é verificado novamente no PostgreSQL.
- Aplicar migrações até 017. Criar um login dedicado sem BYPASSRLS, sem privilégio de criação e sem propriedade de tabelas, autorizado a assumir analytics_admin. Vincular ao ADMIN_DB no Hyperdrive, separado da credencial do coletor. Desativar cache de consultas nesse vínculo, pois as leituras dependem da identidade por transação. Nunca entregar esse login ao navegador.
- O Worker administrativo não opera sem o vínculo do banco e as variáveis públicas. O arquivo de configuração não inclui IDs de recursos ou credenciais. Validar configurações do provedor, tempo de CPU, custos, proteção contra abuso, cópias de segurança e recuperação antes de publicar.

## Endpoints de mesma origem

| Rota | Acesso |
|---|---|
| GET /api/config | Modo e configuração pública do cliente |
| GET /api/v1/context | Espaços e sites visíveis ao usuário |
| GET /api/v1/sites/{id}/campaigns?days=7 | [Campanhas](campanhas.md), metas e sessões agregadas para membros. Aceita 1, 7, 14 ou 30 dias conforme retenção e `goal` opcional com UUID da meta. |
| GET /api/v1/sites/{id}/campaigns/catalog | Combinações ativas para a integração do site, disponível para membros. |
| POST /api/v1/sites/{id}/campaigns | Proprietário cadastra `campaign`, `source` e `medium`. Duplicidade ou limite de 50 ativas retorna 409. |
| POST /api/v1/sites/{id}/campaigns/{key}/archive | Proprietário arquiva a combinação com corpo `{}`. |
| GET /api/v1/sites/{id}/goals?days=7 | [Metas e funis](metas.md) para membros. Aceita 1, 7, 14 e 30 dias, limitados pela retenção. |
| POST /api/v1/sites/{id}/goals | Proprietário cadastra nome e etapas ordenadas no formato `tipo:codigo`. |
| POST /api/v1/sites/{id}/goals/{goal}/confirm | Proprietário verifica o resultado com o campo `receipt`, UUID v4 do evento final. |
| POST /api/v1/sites/{id}/goals/{goal}/archive | Proprietário arquiva a meta com corpo JSON vazio `{}`. |
| GET /api/v1/sites/{id}/comparison?days=14 | Comparação de 1 a 90 dias encerrados por período para membros do espaço, com finais opcionais end e previousEnd. |
| GET /api/v1/sites/{id}/summary?days=14 | Leitura da associação, com janela de 7, 14, 30 ou 90 dias |
| POST /api/v1/sites/{id}/access | [Sessões e IPs](acessos.md) por site, exclusivo do proprietário. Pesquisa no corpo por IP completo, dias e página. |
| GET /api/v1/sites/{id}/navigation?days=14 | [Páginas, seções e caminhos](paginas.md) agregados por site para membros do espaço, nos mesmos períodos do resumo |
| GET /api/v1/sites/{id}/navigation?days=14&journey=1 | Inclui [indicadores por sessão](paginas.md#por-sessão) agrupados por página e seção dentro da retenção efetiva. A aba de caminhos usa a consulta sem esse parâmetro. |
| GET /api/v1/sites/{id}/behavior?days=14 | Indicadores de sessão por grupo para membros do espaço, nos mesmos períodos do resumo |
| GET /api/v1/sites/{id}/performance?days=14&device=all | [Desempenho](desempenho.md) para membros do espaço. Aceita 1, 7, 14 ou 30 dias e os filtros all, mobile, tablet ou desktop. |
| GET /api/v1/health | Resposta básica da API para uma sessão autenticada |
| GET /api/v1/sites/{id}/health | Verificação da transação de leitura do site e do processo de coleta após confirmar o vínculo |
| GET /api/v1/sites/{id}/storage | [Estimativa de armazenamento](infraestrutura.md) limitada às linhas do site para membros do espaço |
| POST /api/v1/sites/{id}/installation | Consulta por membros do espaço. Retorna a última atividade em 24 horas e, opcionalmente, a confirmação do recibo de visualização em até 15 minutos. |
| POST /api/v1/sites | Proprietário do espaço solicitado |
| PUT /api/v1/sites/{id} | Proprietário do espaço do site |

O cadastro aceita até dez origens e cinquenta dimensões por configuração, com detalhes por 1 a 30 dias. A edição substitui a lista de origens e desativa as dimensões removidas para preservar referências históricas. As alterações feitas pela API gravam ação, ator, horário e site em analytics.site_audit na mesma transação. O dono do espaço pode consultar o registro no banco. Ainda não há tela de auditoria nem restauração de versões.
