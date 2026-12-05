import { Prisma } from "@/generated/prisma/client";

/** Read only server-recorded replacement decisions. A Phase 2 supplementary snapshot alone is insufficient. */
export function verifiedReplacementHandoffSql(metadata: Prisma.Sql, recordedAt: Prisma.Sql, product: Prisma.Sql) {
  const result = Prisma.sql`${metadata}->'verifiedSearchResult'`;
  const accepted = Prisma.sql`${metadata}->'acceptedSearchResult'`;
  const selected = Prisma.sql`${accepted}->'selection'`;
  const authorization = Prisma.sql`${accepted}->'authorization'`;
  const acceptedAt = Prisma.sql`${accepted}->>'acceptedAtMs'`;
  const requestedAt = Prisma.sql`${accepted}->>'requestedAtMs'`;
  const selectionDeadline = Prisma.sql`${selected}->>'expiresAt'`;
  const authorizationDeadline = Prisma.sql`${authorization}->>'expiresAtMs'`;
  return Prisma.sql`COALESCE((
    ${result}->'version' = '2'::jsonb AND ${accepted}->'version' = '2'::jsonb
    AND ${accepted}->>'requestId' = ${metadata}->>'operationalRequestId'
    AND ${accepted}->>'bindingId' = ${result}->>'bindingId'
    AND ${accepted}->>'owner' = ${result}->>'owner'
    AND ${accepted}->>'environment' = ${metadata}->>'environment'
    AND COALESCE(${metadata}->>'correlationReason', '') IN ('', 'search_persistence_pending')
    AND ${accepted}->>'product' = lower(${product})
    AND ${accepted}->>'transport' IN ('web', 'ios', 'android')
    AND jsonb_typeof(${selected}->'resultId') = 'string'
    AND ${selected}->>'resultId' = ${metadata}->>'resultId'
    AND jsonb_typeof(${selected}->'generation'->'id') = 'string'
    AND length(${selected}->'generation'->>'id') BETWEEN 1 AND 512
    AND ${selected}->'generation'->>'id' !~ '[[:space:][:cntrl:]]'
    AND CASE WHEN ${product} = 'CAR' THEN jsonb_typeof(${selected}->'rateId') = 'string'
      AND length(${selected}->>'rateId') BETWEEN 1 AND 512
      AND ${selected}->>'rateId' !~ '[[:space:][:cntrl:]]'
      ELSE ${selected}->>'rateId' IS NULL END
    AND ${authorization}->>'scope' ~ '^[a-zA-Z0-9:_-]{1,200}$'
    AND jsonb_typeof(${accepted}->'acceptedAtMs') = 'number'
    AND jsonb_typeof(${accepted}->'requestedAtMs') = 'number'
    AND jsonb_typeof(${selected}->'expiresAt') = 'number'
    AND jsonb_typeof(${authorization}->'expiresAtMs') = 'number'
    AND ${result}->'acceptedAtMs' = ${accepted}->'acceptedAtMs'
    AND CASE WHEN ${acceptedAt} ~ '^[0-9]{13}$' AND ${requestedAt} ~ '^[0-9]{13}$'
      AND ${selectionDeadline} ~ '^[0-9]{13}$' AND ${authorizationDeadline} ~ '^[0-9]{13}$'
    THEN (${requestedAt})::bigint <= (${acceptedAt})::bigint
      AND (${acceptedAt})::bigint < (${selectionDeadline})::bigint
      AND (${acceptedAt})::bigint < (${authorizationDeadline})::bigint
      AND (to_timestamp((${acceptedAt})::double precision / 1000) AT TIME ZONE 'UTC') <= ${recordedAt}
    ELSE FALSE END
  ), FALSE)`;
}
