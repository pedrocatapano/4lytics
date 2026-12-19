# Banco e ciclo dos eventos

## Instalação e permissões

O laboratório roda em PGlite. Os testes nativos usam PostgreSQL 17. O esquema usa UNIQUE NULLS NOT DISTINCT para as contagens diárias, inclusive nas visualizações sem dimensão.

| Migração | Efeito |
|---|---|
| [001](../database/migrations/001_collection.sql) | Cria schema privado, sites, origens e eventos. |
| [002](../database/migrations/002_tenancy.sql) | Adiciona espaços de trabalho, membros, catálogo, limite de entrada e políticas de linha. Cada site legado ganha um espaço sem membros e mantém o catálogo antigo. |
| [003](../database/migrations/003_retention.sql) | Adiciona contagens diárias, papel e rotina de manutenção. |
| [004](../database/migrations/004_site_management.sql) | Adiciona o papel administrativo, as políticas de alteração pelo proprietário e a auditoria de sites. |
| [005](../database/migrations/005_behavior.sql) | Adiciona sessões opcionais, indicadores agregados e retenção para os dois tipos de detalhe. |
| [006](../database/migrations/006_web_samples.sql) | Adiciona amostras técnicas por documento, revisão e descarte. |
| [007](../database/migrations/007_live.sql) | Indexa a última atividade e atualiza o horário quando uma sessão progride. O histórico usa esse registro para estimar o fim da sessão. |
| [008](../database/migrations/008_navigation.sql) | Autoriza páginas no catálogo e preserva o contexto de [páginas e seções](paginas.md) na coleta e na consolidação. |
| [009](../database/migrations/009_goals.sql) | Adiciona [metas e progresso](metas.md), auditoria e avanço ordenado apenas para lotes autorizados com sessão. O progresso expira com o detalhe da sessão por exclusão em cascata. |
| [010](../database/migrations/010_campaigns.sql) | Cria o catálogo de [campanhas](campanhas.md) e relaciona a sessão à combinação por chave composta de site e campanha. O coletor confere o catálogo ativo e mantém a atribuição original nas atualizações. |
| [011](../database/migrations/011_journeys.sql) | Acrescenta um [resumo de navegação](paginas.md#por-sessão) opcional em `visits.journey`, com códigos validados, tempos cumulativos e revisão. A estimativa de espaço de sessões inclui o campo. A compactação o descarta com a sessão. |
| [012](../database/migrations/012_access_records.sql) | Registra o final informado da sessão, os cliques e os [dados de acesso cifrados](acessos.md). A política do banco restringe os registros ao proprietário e a exclusão ocorre em cascata. |
| [013](../database/migrations/013_access_location.sql) | Agrupa localidades por chave HMAC específica do site e preserva o endereço e a localização da primeira coleta. Mantém a assinatura anterior de coleta durante a atualização. |
| [014](../database/migrations/014_heatmap.sql) | Histórica. Introduziu a grade de posições removida na migração 017. |
| [015](../database/migrations/015_access_country.sql) | Adiciona a chave HMAC por site para agrupar o país da primeira coleta sem gravá-lo em texto aberto. A consulta continua compatível com sessões anteriores. |
| [016](../database/migrations/016_access_region.sql) | Acrescenta uma chave por site, país e região para filtrar as sessões por estado. Mantém a assinatura anterior do coletor durante a atualização. |
| [017](../database/migrations/017_remove_click_grid.sql) | Exclui a grade e seus recibos e restaura a manutenção anterior. Preserva os cliques por sessão. |

Executar uma vez, em ordem, com conta de migração que possa criar e administrar os papéis. São globais ao cluster e não possuem login. A criação falha se já existirem. Em ambiente persistente, verificar os papéis e os privilégios do provedor, preparar backup e testar a restauração em instância separada. Não executar o inicializador de dados sintéticos em ambiente persistente. Para reverter uma atualização com dados, bloquear escritas e restaurar uma cópia validada ou aplicar uma correção versionada. A consolidação descarta os IDs individuais.

| Papel | Acesso previsto |
|---|---|
| analytics_collector | Chamar analytics.collect para conferir a origem ou enviar eventos e sessões. Chamar analytics.observe para enviar amostras técnicas. Sem leitura direta das tabelas. |
| analytics_writer | Proprietário interno das funções de coleta, sem login. Pode consultar configuração, atualizar limites, inserir eventos e atualizar sessões e amostras técnicas. Não conceder à aplicação. |
| analytics_reader | Leitura das linhas de espaços dos quais o sujeito autenticado participa. |
| analytics_admin | Herda leitura restrita e permite gravar configurações de sites e auditoria quando o usuário é proprietário do espaço. |
| analytics_maintenance | Ler sites e eventos, excluir detalhes e manter agregados. Privilegiado em todos os espaços, exclusivo para manutenção. |

A rotina [SECURITY DEFINER](https://www.postgresql.org/docs/current/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY) fixa o caminho de resolução, revoga execução pública e usa um proprietário sem posse das tabelas. Os logins futuros devem ser distintos, sem privilégios de proprietário ou BYPASSRLS. O Worker público deve usar apenas o papel de coleta, com cache de consultas do Hyperdrive desativado para esta operação com efeitos de escrita. Manter o schema analytics fora da Data API pública.

## Isolamento

Cada associação dá acesso de leitura a todos os sites do espaço. Para separar conjuntos de leitores, usar espaços distintos. Os dois perfis podem consultar métricas. O proprietário também gerencia sites pela [API administrativa](painel.md) e pode consultar a auditoria no banco. A [RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) parte da associação por usuário, restringe sites e depois origens, catálogo, eventos e totais pelos IDs dos sites visíveis.

O serviço de leitura é uma fronteira de confiança. Ele precisa validar o token, abrir uma transação e atribuir o sujeito autenticado com set_config local à transação. Consulta e encerramento devem usar a mesma conexão. O laboratório usa um usuário sintético fixo. O contexto SQL é configurável por quem detém a conexão e não autentica um usuário. Nunca expor credenciais de leitura ao navegador. Não guardar a identidade como estado permanente da conexão nem obter seu valor de cabeçalhos arbitrários.

## Retenção e contagem

- O horário de recebimento vem do banco. Cada site escolhe de 1 a 30 dias de 24 horas para detalhes, com padrão de 30. É o prazo para o dado se tornar elegível para exclusão. O atraso do agendador e os lotes pendentes afetam a remoção física.
- A rotina analytics.compact processa até 5.000 eventos, 5.000 sessões e 5.000 amostras técnicas por chamada por padrão, no máximo 10.000 de cada tipo. O retorno soma as remoções das três tabelas. Dois processos na mesma base se alternam por trava de transação. Sites desativados permanecem sujeitos à limpeza.
- O banco retira detalhes e soma apenas linhas removidas por dia UTC, site, tipo, dimensão e página de contexto numa única transação. O resumo soma linhas recentes e histórico na mesma consulta. O histórico mantém até 365 datas UTC, incluindo hoje. Nenhum agregado contém o ID do evento.
- Para as sessões, a data é a do primeiro recebimento. O histórico agrupa por dia UTC, site, faixa de tela, origem e maior marco de rolagem, sem ID. A visão `analytics.visit_totals` aplica as permissões do leitor sobre as duas tabelas. A [definição dos indicadores](comportamento.md) vale para o histórico e para os detalhes.
- A deduplicação vale enquanto o detalhe existe. Um reenvio tardio após a remoção volta a contar. O SDK mantém a fila só em memória e tenta reenviar apenas uma vez após falha transitória.
- [Agendamento](../database/jobs/retention.sql) via [pg_cron](https://supabase.com/docs/guides/cron/quickstart). O agendamento usa o papel `analytics_maintenance` durante a transação, aos minutos 07, 22, 37 e 52 de cada hora. Em um ambiente novo, aplicar uma única vez após habilitar a extensão e conferir as permissões. O arquivo agenda exclusões recorrentes. A [consulta de estado](../database/jobs/retention-status.sql) é somente leitura e sinaliza falhas ou atraso superior a 30 minutos. Pode haver dados elegíveis entre lotes. Se persistirem, conferir o histórico de execuções e a capacidade de processamento.

- O relatório de [desempenho](desempenho.md) calcula percentis sobre os documentos disponíveis até o limite de dias de retenção. O descarte remove os detalhes técnicos sem consolidar percentis. O coletor só acessa esses dados pela função `analytics.observe`.

## Cotas e limitações

O orçamento padrão é de 120 lotes por site e minuto de relógio no banco. É compartilhado pelas origens aceitas e serializado no contador daquele site. Lotes recusados pelo catálogo, atualizações de sessão, amostras técnicas e reenvios contam. Preflight não consome esse orçamento, mas usa rede e banco. Um cliente externo pode declarar origens falsas. Antes de abrir o endpoint, aplicar também limite de requisições e de custo antes do banco, com bloqueios para origens desconhecidas e monitoramento de saturação.

A leitura de resumo do laboratório existe apenas no servidor de desenvolvimento em loopback. Os testes usam dados sintéticos e não fazem chamadas ao Supabase.
