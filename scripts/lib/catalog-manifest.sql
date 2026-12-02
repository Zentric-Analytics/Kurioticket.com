-- Catalog metadata only. No application rows, sequence values or raw definitions
-- leave the server. Local settings expire with the read-only transaction.
WITH settings AS MATERIALIZED (
  SELECT pg_catalog.set_config('search_path', 'pg_catalog', true) AS path,
    pg_catalog.set_config('TimeZone', 'UTC', true) AS timezone,
    pg_catalog.set_config('DateStyle', 'ISO, YMD', true) AS dates,
    pg_catalog.set_config('IntervalStyle', 'postgres', true) AS intervals,
    pg_catalog.set_config('extra_float_digits', '3', true) AS floats,
    pg_catalog.set_config('standard_conforming_strings', 'on', true) AS strings,
    pg_catalog.set_config('bytea_output', 'hex', true) AS bytes
), relations AS MATERIALIZED (
  SELECT c.*, n.nspname FROM settings s
  JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid WHERE s.path = 'pg_catalog'
), types AS MATERIALIZED (
  SELECT t.*, n.nspname FROM settings s
  JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  JOIN pg_catalog.pg_type t ON t.typnamespace = n.oid WHERE s.path = 'pg_catalog'
), definitions(kind, identity, definition) AS (
  SELECT 'relations', pg_catalog.jsonb_build_array(r.nspname, r.relname)::text,
    pg_catalog.jsonb_build_array(r.relkind, r.relpersistence, r.relrowsecurity, r.relforcerowsecurity,
      r.relreplident, r.relispartition)::text
  FROM relations r WHERE r.relkind IN ('r', 'p')
  UNION ALL
  SELECT 'columns', pg_catalog.jsonb_build_array(r.nspname, r.relname, a.attname)::text,
    pg_catalog.jsonb_build_array(pg_catalog.row_number() OVER (PARTITION BY r.oid ORDER BY a.attnum), tn.nspname, t.typname, a.atttypmod, a.attndims,
      a.attnotnull, a.attidentity, a.attgenerated, cn.nspname, co.collname,
      pg_catalog.pg_get_expr(d.adbin, d.adrelid, false))::text
  FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid
  JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
  JOIN pg_catalog.pg_namespace tn ON tn.oid = t.typnamespace
  LEFT JOIN pg_catalog.pg_collation co ON co.oid = a.attcollation
  LEFT JOIN pg_catalog.pg_namespace cn ON cn.oid = co.collnamespace
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum
  WHERE r.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraints', pg_catalog.jsonb_build_array(r.nspname, r.relname, c.conname)::text,
    pg_catalog.jsonb_build_array(c.contype, c.conenforced, c.convalidated, c.condeferrable,
      c.condeferred, c.conislocal, c.connoinherit, c.conperiod,
      pg_catalog.pg_get_constraintdef(c.oid, false),
      (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.tgtype, t.tgenabled,
        t.tgdeferrable, t.tginitdeferred, pn.nspname, p.proname)
        ORDER BY t.tgtype, pn.nspname COLLATE pg_catalog."C", p.proname COLLATE pg_catalog."C")
       FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
       JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
       WHERE t.tgconstraint = c.oid AND t.tgisinternal))::text
  FROM relations r JOIN pg_catalog.pg_constraint c ON c.conrelid = r.oid
  WHERE r.relkind IN ('r', 'p')
  UNION ALL
  SELECT 'indexes', pg_catalog.jsonb_build_array(i.nspname, i.relname)::text,
    pg_catalog.jsonb_build_array(pg_catalog.pg_get_indexdef(i.oid, 0, false),
      x.indisvalid, x.indisready, x.indislive, x.indisunique, x.indnullsnotdistinct,
      x.indisprimary, x.indisexclusion, x.indimmediate, x.indisreplident)::text
  FROM relations i JOIN pg_catalog.pg_index x ON x.indexrelid = i.oid
  JOIN relations r ON r.oid = x.indrelid WHERE r.relkind IN ('r', 'p')
  UNION ALL
  SELECT 'enums', pg_catalog.jsonb_build_array(t.nspname, t.typname)::text,
    COALESCE((SELECT pg_catalog.jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)::text
      FROM pg_catalog.pg_enum e WHERE e.enumtypid = t.oid), '[]')
  FROM types t WHERE t.typtype = 'e'
  UNION ALL
  SELECT 'sequences', pg_catalog.jsonb_build_array(r.nspname, r.relname)::text,
    pg_catalog.jsonb_build_array(n.nspname, t.typname, q.seqstart, q.seqincrement,
      q.seqmin, q.seqmax, q.seqcache, q.seqcycle, r.relpersistence)::text
  FROM relations r JOIN pg_catalog.pg_sequence q ON q.seqrelid = r.oid
  JOIN pg_catalog.pg_type t ON t.oid = q.seqtypid
  JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
  UNION ALL
  SELECT 'triggers', pg_catalog.jsonb_build_array(r.nspname, r.relname, t.tgname)::text,
    pg_catalog.jsonb_build_array(pg_catalog.pg_get_triggerdef(t.oid, false), t.tgenabled)::text
  FROM relations r JOIN pg_catalog.pg_trigger t ON t.tgrelid = r.oid
  WHERE r.relkind IN ('r', 'p') AND NOT t.tgisinternal
), records AS MATERIALIZED (
  SELECT kind,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(identity, 'UTF8')), 'hex') AS identity,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(definition, 'UTF8')), 'hex') AS definition
  FROM definitions LIMIT 20001
), kinds(kind) AS (
  VALUES ('columns'), ('constraints'), ('enums'), ('indexes'), ('relations'), ('sequences'), ('triggers')
), groups AS (
  SELECT k.kind, pg_catalog.jsonb_build_object(
    'count', (SELECT pg_catalog.count(*) FROM records r WHERE r.kind = k.kind),
    'digest', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(COALESCE(
      (SELECT pg_catalog.string_agg(r.identity || ':' || r.definition || E'\n', '' ORDER BY r.identity COLLATE pg_catalog."C")
        FROM records r WHERE r.kind = k.kind), ''), 'UTF8')), 'hex'),
    'records', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'identity', r.identity, 'definition', r.definition) ORDER BY r.identity COLLATE pg_catalog."C")
      FROM records r WHERE r.kind = k.kind), '[]'::jsonb)) AS data
  FROM kinds k
)
-- Reject an oversized catalog before constructing class arrays. The extra row
-- detects overflow; it is never accepted as a complete truncated inventory.
SELECT CASE WHEN (SELECT pg_catalog.count(*) FROM records) > 20000 THEN NULL
ELSE pg_catalog.jsonb_build_object(
  'version', 1,
  'postgresMajor', pg_catalog.current_setting('server_version_num')::integer / 10000,
  'capturedAt', pg_catalog.to_char(pg_catalog.statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'extractorDigest', '__EXTRACTOR_DIGEST__',
  'classes', (SELECT pg_catalog.jsonb_object_agg(kind, data) FROM groups),
  'unsupported', pg_catalog.jsonb_build_object(
    'collations', (SELECT pg_catalog.count(*) FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid WHERE r.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND a.attcollation <> 0),
    'sequenceDependencies', (SELECT pg_catalog.count(*) FROM relations WHERE relkind = 'S'),
    'domains', (SELECT pg_catalog.count(*) FROM types WHERE typtype = 'd'),
    'extensions', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_extension),
    'partitions', (SELECT pg_catalog.count(*) FROM relations r WHERE r.relkind IN ('p', 'I') OR r.relispartition
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid = r.oid OR i.inhparent = r.oid)),
    'policies', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_policy p JOIN relations r ON r.oid = p.polrelid),
    'routines', (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'),
    'views', (SELECT pg_catalog.count(*) FROM relations WHERE relkind IN ('v', 'm')),
    'otherRelations', (SELECT pg_catalog.count(*) FROM relations WHERE relkind NOT IN ('r', 'p', 'i', 'I', 'S', 'v', 'm')),
    'otherTypes', (SELECT pg_catalog.count(*) FROM types t WHERE t.typtype NOT IN ('e', 'd')
      AND NOT (t.typtype = 'b' AND t.typelem <> 0)
      AND NOT (t.typtype = 'c' AND EXISTS (SELECT 1 FROM relations r WHERE r.oid = t.typrelid AND r.relkind IN ('r', 'p'))))
  )
) END AS manifest;
