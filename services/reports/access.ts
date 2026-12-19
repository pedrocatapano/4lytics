// A janela e a busca por IP delimitam a escala antes do recorte por filtros.
const scope = `
  FROM analytics.access_records a
  JOIN analytics.visits v ON v.site_id=a.site_id AND v.id=a.visit_id
  WHERE a.site_id=$1 AND ($2::text IS NULL OR a.lookup=$2)
    AND v.started_at >= now()-$3::int*interval '24 hours'
    AND v.started_at <= least(now(),to_timestamp($4::float8/1000))
`

export const accessBounds = `
 SELECT ceil(extract(epoch from now())*1000)::float8 AS anchor,
   floor(extract(epoch from min(v.started_at))*1000)::float8 AS first,
   floor(extract(epoch from max(v.started_at))*1000)::float8 AS last,
   coalesce(json_agg(json_build_object('id',v.id,'sealed',a.sealed))
     FILTER (WHERE a.location_key IS NULL OR a.country_key IS NULL OR ($5::text IS NOT NULL AND a.region_key IS NULL AND a.country_key=$5)),'[]') AS legacy
 ${scope}
`

// Cada dimensão conta as sessões que passam pelos demais filtros. Só a lista
// de detalhes e os valores exibidos na lateral são paginados.
export const accessSummary = `
 WITH entries AS (
   SELECT v.id,v.started_at,v.active,a.clicks,v.source,v.device,a.lookup AS address,
     coalesce(a.location_key,$5::jsonb->v.id::text->>'location') AS location,
     coalesce(a.country_key,$5::jsonb->v.id::text->>'country') AS country,
     coalesce(a.region_key,$5::jsonb->v.id::text->>'region') AS region,
     CASE WHEN v.ended_at IS NOT NULL
       OR greatest(v.started_at,v.last_activity_at,a.last_click_at)<=now()-interval '30 minutes'
       OR v.started_at<=now()-interval '24 hours' THEN 'closed' ELSE 'open' END AS state,
     floor((extract(epoch from v.started_at)*1000-$6::bigint)/$7::bigint)::int AS bin
   ${scope}
 ), evaluated AS MATERIALIZED (
   SELECT e.*,array_remove(ARRAY[
     CASE WHEN $16::text IS NOT NULL AND region IS DISTINCT FROM $16 THEN 'region' END,
     CASE WHEN $15::text IS NOT NULL AND country IS DISTINCT FROM $15 THEN 'country' END,
     CASE WHEN $8::jsonb ? 'state' AND NOT (($8::jsonb->'state') ? state) THEN 'state' END,
     CASE WHEN $8::jsonb ? 'device' AND NOT (($8::jsonb->'device') ? device) THEN 'device' END,
     CASE WHEN $8::jsonb ? 'source' AND NOT (($8::jsonb->'source') ? source) THEN 'source' END,
     CASE WHEN $8::jsonb ? 'address' AND NOT (($8::jsonb->'address') ? address) THEN 'address' END,
     CASE WHEN $8::jsonb ? 'location' AND NOT (($8::jsonb->'location') ? location) THEN 'location' END
   ],NULL) AS misses
   FROM entries e
 ), matched AS MATERIALIZED (
   SELECT * FROM evaluated WHERE cardinality(misses)=0
 ), selected AS MATERIALIZED (
   SELECT * FROM matched WHERE $9::int IS NULL OR bin=$9
 ), countries AS (
   SELECT country, count(*)::int AS count, min(id::text)::uuid AS sample
   FROM selected GROUP BY country
 ), regions AS (
   -- A lista permanece navegável entre estados. Mantém o intervalo e os demais filtros.
   SELECT region,count(*)::int AS count,min(id::text)::uuid AS sample
   FROM evaluated WHERE $15::text IS NOT NULL AND (cardinality(misses)=0 OR misses=ARRAY['region'])
     AND ($9::int IS NULL OR bin=$9)
   GROUP BY region
 ), histogram AS (
   SELECT bin,count(*)::int AS total,count(*) FILTER(WHERE state='closed')::int AS closed
   FROM matched GROUP BY bin
 ), counts AS (
   SELECT f.kind, f.value,min(e.id::text)::uuid sample,
     count(*) FILTER(WHERE (cardinality(e.misses)=0 OR e.misses=ARRAY[f.kind])
       AND ($9::int IS NULL OR e.bin=$9))::int AS count
   FROM evaluated e CROSS JOIN LATERAL (VALUES
      ('state',e.state), ('device',e.device), ('source',e.source),
      ('address',e.address), ('location',e.location)
   ) f(kind,value)
   GROUP BY f.kind,f.value
 ), ranked AS (
   SELECT c.*,row_number() OVER (PARTITION BY kind ORDER BY count DESC,value) AS pos,
     CASE kind WHEN 'address' THEN $10::int WHEN 'location' THEN $11::int ELSE 0 END AS skip
   FROM counts c
 ), options AS (
   SELECT r.kind,r.value,r.count,r.sample,a.sealed
   FROM ranked r LEFT JOIN analytics.access_records a
     ON r.kind IN ('address','location') AND a.site_id=$1 AND a.visit_id=r.sample
   WHERE r.pos>r.skip AND r.pos<=r.skip+$12::int
   ORDER BY r.kind,r.pos
 ), recent AS (
   SELECT id,state FROM selected ORDER BY started_at DESC,id DESC LIMIT $13 OFFSET $14
 ), detail AS (
   SELECT v.id,a.sealed,v.started_at AS started,
     greatest(v.started_at,v.last_activity_at,a.last_click_at) AS last,v.ended_at AS ended,
     (r.state='closed') AS closed,v.device,v.source,v.active,v.views,v.contact,v.depth,v.journey,a.clicks,c.campaign
   FROM recent r JOIN analytics.visits v ON v.site_id=$1 AND v.id=r.id
   JOIN analytics.access_records a ON a.site_id=v.site_id AND a.visit_id=v.id
   LEFT JOIN analytics.campaigns c ON c.site_id=v.site_id AND c.id=v.campaign_id
 )
 SELECT count(*)::int AS total,coalesce(sum(active),0)::float8 AS active,
   sum(clicks)::float8 AS clicks,count(clicks)::int AS measured,coalesce(max(active),0)::int AS longest,
   coalesce((SELECT json_agg(json_build_object('count',c.count,'id',c.sample,'sealed',a.sealed))
      FROM countries c JOIN analytics.access_records a ON a.site_id=$1 AND a.visit_id=c.sample),'[]') AS countries,
   coalesce((SELECT json_agg(json_build_object('count',r.count,'id',r.sample,'sealed',a.sealed))
      FROM regions r JOIN analytics.access_records a ON a.site_id=$1 AND a.visit_id=r.sample),'[]') AS regions,
   coalesce((SELECT json_agg(h) FROM histogram h),'[]') AS histogram,
   coalesce((SELECT json_agg(o) FROM options o),'[]') AS options,
   coalesce((SELECT json_object_agg(kind,n) FROM (SELECT kind,count(*) n FROM counts GROUP BY kind) s),'{}') AS sizes,
   coalesce((SELECT json_agg(d ORDER BY d.started DESC,d.id DESC) FROM detail d),'[]') AS records
 FROM selected
`
