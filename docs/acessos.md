# Sessões e IPs

## Explorar sessões

A busca por IP completo e período consulta todo o conjunto autorizado do site. O gráfico agrupa os horários de início das sessões retornadas. Clique em uma barra para recortar a lista pelo intervalo ou clique de novo para desfazer. Os filtros aceitam vários valores no mesmo grupo. Por exemplo, selecionar **Celular** e **Tablet** junto com **Busca** mostra os dois tipos de dispositivo que vieram de busca.

A busca, os filtros, os totais e o histograma cobrem o período inteiro, limitado pela retenção. A lista de detalhes mostra 25 sessões por página. Os IPs e as localidades são listados em grupos de 15 opções, com até 30 seleções por dimensão. Cada opção informa quantas sessões atendem aos outros filtros. A busca no topo aceita um endereço completo.

O gráfico mostra a distribuição de todas as sessões que atendem aos filtros laterais. Selecionar uma barra restringe a tabela, as contagens laterais e os totais ao intervalo escolhido. O gráfico mantém os demais intervalos visíveis. **Redefinir** limpa os filtros e a barra, preservando o período e a busca. **Atualizar** inclui as novas sessões e volta à primeira página.

## Distribuição geográfica

O mapa em **Sessões e IPs** segue a busca por IP, os filtros laterais, a janela de acessos e o intervalo selecionado no histograma. A API conta todas as sessões correspondentes antes de paginar. Cada porcentagem usa o total filtrado, incluindo **Sem país informado**. Uma mesma pessoa pode gerar diversas sessões.

Para alcançar países pequenos, use **+** e **−** para ampliar até 16 vezes ou reduzir. Arraste o mapa ampliado para deslocar a área visível. Com o ponteiro sobre o mapa, Ctrl ou Cmd e a roda do mouse ampliam em torno do cursor. **Restaurar mapa** volta à escala inicial e mantém os filtros. Os controles também funcionam na visualização regional.

O campo **Buscar país** aceita o nome sem acentos ou o código de duas letras, como `PT`. Pressione Enter para abrir o primeiro resultado ou selecione uma linha. Dentro do país, use o mesmo campo para procurar estados ou regiões por nome e código. Os percentuais continuam relativos ao conjunto de sessões, mesmo quando a busca reduz a lista.

Selecione um país no mapa ou na lista. O painel abre as divisões administrativas e mostra a distribuição das sessões daquele país. O Brasil tem os 26 estados e o Distrito Federal. Selecione uma área no desenho, uma sigla com linha indicadora ou uma linha da lista. O gráfico, os registros e os totais passam a refletir a seleção. A distribuição mantém os outros estados para comparação, com percentuais sobre o total do país incluindo as sessões sem região. Uma área com zero sessões também pode ser selecionada.

Clique novamente no estado ou use **Remover filtro de região** para limpar a seleção regional. Use **Mundo** para voltar à distribuição global. Recolher o mapa mantém o filtro ativo. Trocar o período preserva o país, a região e os filtros laterais, mas remove o intervalo do histograma. Uma nova busca por IP começa sem os filtros anteriores.

O marcador representa o país inteiro. A cidade e a região aproximadas aparecem nos detalhes quando disponíveis. VPN, rede corporativa e proxies podem alterar a localização observada. A prévia usa sessões fictícias distribuídas entre cinco países e duas sessões sem localização. Em uma visita local o IP de loopback fica sem país. Em produção a fonte precisa ser validada com o provedor de entrada.

O mapa mundial usa a [projeção Natural Earth I](https://proj.org/en/stable/operations/projections/natearth.html) com a mesma escala nos dois eixos. O painel usa contornos simplificados da [Natural Earth](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/), distribuídos com o painel conforme os [termos da base](https://www.naturalearthdata.com/about/terms-of-use/). O navegador não envia o IP a um serviço de mapas. A simplificação pode omitir algumas ilhas e territórios. A lista permite escolher países sem contorno disponível. Para regenerar o arquivo, salve a [base 5.1.2](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson) em `dist/countries.geojson` e execute `node tools/world.ts` na raiz.

As [divisões administrativas da Natural Earth](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/) ficam em arquivos locais. O painel carrega apenas o mapa regional escolhido. Algumas ilhas e áreas distantes aparecem deslocadas e em outra escala para facilitar o clique. Em áreas muito pequenas, use o ponto ou a lista. A definição das regiões pode variar entre o provedor de rede e a base cartográfica. O painel mantém regiões sem correspondência na lista com o nome recebido. A categoria **Região não informada** reúne sessões sem identificação regional. Para regenerar os arquivos e o índice de nomes, salve a [base regional 5.1.2](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson) em `dist/states.geojson` e execute `node tools/regions.ts`.

Para conferir a versão preenchida, execute `npm run dashboard:preview -- --port=4191` e abra [4lytics com dados sintéticos](http://127.0.0.1:4191/#acessos). Os endereços e as cidades são fictícios e os horários de início dependem de quando a prévia foi iniciada.

## Conferir a coleta local

Na raiz, rode `npm run dashboard:preview -- --empty --port=4182`. Acesse [Sessões e IPs](http://127.0.0.1:4182/#acessos) como proprietário. Essa instância usa um site local, armazenamento em memória, chave temporária e nenhuma visita pré-carregada. Os dados desaparecem ao reiniciar. O modo local oferece perfis de teste em loopback e não deve ser exposto na rede.

1. Abra [Visita local](http://127.0.0.1:4182/visita) e escolha **Autorizar esta visita**.
2. Abra **Projetos**, permaneça alguns segundos na página e pressione **Encerrar medição**.
3. Atualize a consulta no painel, clique na linha e use **Histórico deste IP**. O endereço esperado é `127.0.0.1`. A conexão local não tem cidade atribuída.
4. Em uma segunda visita, o IP pode se repetir. O total de sessões aumenta. Uma pessoa pode usar endereços diferentes e várias pessoas podem compartilhar o mesmo IP.

## O que é registrado

O [SDK](../packages/tracker-sdk/README.md) deve estar autorizado com `measureVisits: true`. O endereço é o da conexão no primeiro lote de sessão aceito com metadados de rede disponíveis. Uma troca de rede não substitui o IP de entrada da sessão. Instâncias anteriores, eventos sem sessão, acessos bloqueados pelo navegador e requisições que não chegam ao coletor não são reconstruídos.

A coleta de cliques, a duração por código e o sinal de fim exigem também `measureNavigation: true`. O contador acumula ativações `click` confiáveis do navegador com foco. Não envia elementos do DOM, URLs, coordenadas ou texto. Em uma sessão sem esse módulo, a coluna exibe um traço. A soma de cliques inclui apenas sessões medidas. O navegador mede o tempo ativo em segundos inteiros desde a autorização. O primeiro registro usa o horário de recebimento do lote no servidor. Em uma visita curta, o tempo ativo pode superar o intervalo entre o primeiro e o último registro.

A saída declarada em `tracker.finish()` ou em `pagehide` sem preservação em cache fecha a medição quando o lote chega ao servidor. Uma interrupção pode impedir a entrega. Sem esse sinal, o painel estima o encerramento após 30 minutos sem progresso ou 24 horas desde o início. O horário de última atividade representa o último progresso registrado. A revogação pelo SDK descarta a fila pendente sem envio final.

## Acesso administrativo

`POST /api/v1/sites/{id}/access` recebe no corpo JSON `days` (1, 7, 14 ou 30), `page` (a partir de zero) e `ip` opcional (IPv4 ou IPv6 completo). A busca é exata, normaliza IPv6 e retorna até 25 sessões da mais recente para a mais antiga. O período é móvel e limitado aos dias de retenção do site. A consulta exige propriedade no espaço tanto na API quanto na política de linha do banco. O painel mostra o IP integral. As respostas indicam `private, no-store`. Mantenha corpos de requisições e respostas fora dos logs de diagnóstico.

A [consulta do explorador](../services/reports/access.ts) recebe também `filters` com listas de `state`, `device`, `source`, `address` e `location`. O índice `bin` é opcional e começa em zero. Em `facetPages`, as listas de endereços e localidades têm paginação independente. A resposta inclui `analysis` com grupos, escala, intervalos e limite superior de entrada em milissegundos (`asOf`). Ao paginar, o painel reutiliza esse limite. Sessões em andamento podem continuar recebendo atualizações e a retenção continua valendo.

A [migração 016](../database/migrations/016_access_region.sql) adiciona a chave HMAC por site, país e região, preservando a primeira conexão. A API aceita `region` em conjunto com `country`. Use o código retornado em `analysis.regions`, por exemplo `BR-SP` com `BR`. O coletor prioriza o código da região informado pela borda. Se ele não for reconhecido, tenta o nome. Valores sem correspondência recebem o prefixo `~` e a ausência usa `--`. A distribuição regional é calculada com os demais filtros antes da paginação. A troca de país limpa o estado. Sessões antigas sem chave regional são interpretadas ao consultar o país durante a retenção.

A [migração 015](../database/migrations/015_access_country.sql) inclui a chave de agrupamento do país por site. A requisição aceita `country` como código de duas letras maiúsculas ou `--` para país indisponível. A resposta `analysis.countries` contém código e contagem. Para identificar os grupos novos, a API abre no máximo um registro por país além dos detalhes e das opções laterais. As chaves permanecem no servidor. Registros sem a nova chave são processados individualmente até expirarem.

A [migração 013](../database/migrations/013_access_location.sql) adiciona uma chave HMAC de localização por site. A API pode agrupar localidades iguais sem armazenar seus nomes em texto aberto. Registros anteriores sem a chave exigem leitura individual para calcular o grupo até expirarem. Aplicar a migração antes da atualização do coletor e da API.

A [migração 012](../database/migrations/012_access_records.sql) grava o endereço e a localização aproximada juntos em um bloco cifrado por sessão. Usa AES-GCM com IV aleatório de 96 bits e autenticação vinculada ao site e à sessão. O índice HMAC é específico do site. Derivam-se chaves distintas com HKDF. A busca não coloca o IP na URL. A exclusão da sessão pela rotina de compactação elimina o registro associado. A janela da API impede leitura após o prazo mesmo antes da compactação. A remoção física depende da execução da rotina. Revisar também cópias de segurança, retenção e logs de terceiros.

## Ambiente remoto

Aplique as migrações até 017. O coletor e a API administrativa usam o mesmo segredo **ACCESS_KEY**, com 32 bytes aleatórios representados por 64 caracteres hexadecimais, configurado como segredo dos Workers. Nunca inclua essa chave no SDK, repositório ou configurações públicas. Sem a chave o serviço correspondente mantém o recurso desativado. A troca de chave exige antes um plano de migração ou descarte dos registros vigentes. Não há rotação automática.

No servidor local vale o endereço do socket. O Worker de entrada usa [CF-Connecting-IP](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip) e os campos opcionais de cidade, região e país de [request.cf](https://developers.cloudflare.com/workers/runtime-apis/request/). Não consulta um serviço externo por IP. Ignora requisições marcadas como subrequisições de Workers. Verifique a rota de entrada e os ajustes de IPv6 antes de publicar. O IP não funciona como autenticação.

Antes de usar dados reais, validar os dois Workers, segredos, perfis, autenticação forte, contexto de rede, restauração, limpeza agendada e política de privacidade. Documentar as finalidades de segurança e análise, necessidade, base legal, prazo de retenção e atendimento ao titular. O SDK depende da escolha informada pela aplicação. O servidor não consegue provar essa escolha.

[Testes de integração e isolamento](../tests/access.test.ts) · [Teste de navegador](../tests/dashboard/access.e2e.ts)
