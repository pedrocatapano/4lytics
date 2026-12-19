# Usar uma infraestrutura própria

O modo local usa perfis de demonstração e um banco em memória. Mantenha-o restrito ao computador. Para dados persistentes, configure dois Workers, PostgreSQL e Supabase Auth na sua própria conta.

## Banco e autenticação

1. Crie um projeto Supabase com PostgreSQL 17. Aplique as [migrações](../database/migrations) em ordem numérica uma vez, com uma conta de migração. Leia o [guia do banco](banco.md) antes de atualizar uma instalação existente.
2. Execute [roles.sql](../database/supabase/roles.sql). Os papéis de conexão começam sem login. Provisione logins e senhas exclusivos no ambiente protegido do banco. Use `fourlytics_ingest` no coletor e `fourlytics_console` no painel. Não use a conta administrativa nesses serviços.
3. Desative o cadastro público, crie a conta confirmada e vincule seu UUID de Auth como proprietário. Em uma instalação nova, substitua o marcador antes de executar uma vez.

~~~sql
WITH space AS (
  INSERT INTO analytics.workspaces (id, name)
  VALUES (gen_random_uuid(), 'Meu espaço')
  RETURNING id
)
INSERT INTO analytics.memberships (workspace_id, user_id, access_level)
SELECT id, '<UUID_DO_USUARIO>'::uuid, 'owner' FROM space;
~~~

4. Configure o segundo fator no primeiro acesso. Para ativar o descarte por prazo, revise [o agendamento](../database/jobs/retention.sql) e consulte [o estado da rotina](../database/jobs/retention-status.sql).

## Cloudflare Workers

Copie `wrangler.jsonc` para `wrangler.local.jsonc` e `wrangler.admin.jsonc` para `wrangler.admin.local.jsonc` na raiz. As cópias locais são ignoradas pelo Git. Configure nomes, rotas HTTPS e os recursos da sua conta. Os modelos não habilitam uma URL pública por padrão.

| Worker | Configuração | Valor fornecido por você |
| --- | --- | --- |
| Coleta | Hyperdrive `DB` | Conexão de ingestão |
| Painel | Hyperdrive `ADMIN_DB` | Conexão administrativa restrita |
| Painel | Serviço `COLLECTOR` | Nome do Worker de coleta para verificar sua disponibilidade |
| Painel | Variável `PUBLIC_COLLECTOR_ORIGIN` | Origem HTTPS da coleta sem caminho |
| Painel | Variável `SUPABASE_URL` | URL do seu projeto |
| Painel | Variável `SUPABASE_PUBLISHABLE_KEY` | Chave publicável do projeto |
| Ambos | Segredo `ACCESS_KEY` | Mesma chave aleatória de 32 bytes em hexadecimal para proteger IPs |

Desative o cache de consultas dos vínculos, use TLS com verificação do servidor e configure os segredos no provedor antes de liberar tráfego. Nunca envie senhas, chaves privadas ou chaves de serviço ao navegador. O painel publica a URL do Supabase e a chave publicável por design.

## Verificar antes de publicar

~~~sh
npm run build:dashboard
npx wrangler deploy --config wrangler.local.jsonc --dry-run
npx wrangler deploy --config wrangler.admin.local.jsonc --dry-run
~~~

As simulações conferem o empacotamento. Verifique os vínculos e as rotas da sua conta separadamente. Para publicar, execute os mesmos comandos sem `--dry-run`. Confirme que `/health` responde na coleta e que `/api/v1/context` do painel exige autenticação. Cadastre seu domínio em **Sites**, gere o [SDK](instalacao.md) e valide a primeira visita. Consulte o [guia do painel](painel.md) para conhecer as permissões.

## Demonstração pública

O comando `npm run build:demo` cria a versão estática em `dist/showcase` para o caminho `/4lytics/`. Para outro caminho, ajuste `base` em [tools/build-demo.ts](../tools/build-demo.ts). Publique apenas o conteúdo dessa pasta. Para testar, use `npx vite preview --outDir dist/showcase --base /4lytics/`.

Cada aba inicializa seu próprio PGlite, executa as migrações locais e carrega dados fictícios. A API do painel funciona no navegador. Não há coletor remoto, autenticação real nem armazenamento compartilhado. Não use dados reais na demonstração.
