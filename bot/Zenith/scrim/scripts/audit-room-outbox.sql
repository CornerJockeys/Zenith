-- P0-9e: read-only, count-only historical scrim room outbox shape audit.
-- Run explicitly in an authorized operations shell against the intended database.
-- No credentials, payloads, IDs or arbitrary topic strings are returned.
-- Shape conformance is NOT proof that permitted string values are secret-free.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
WITH candidates AS (
  SELECT CASE topic
    WHEN 'scrim.room_planned' THEN 'planned'
    WHEN 'scrim.room_ready' THEN 'ready'
    WHEN 'scrim.room_failed' THEN 'failed'
    ELSE 'other_room_topic'
  END AS kind, payload, published_at IS NOT NULL AS published
  FROM event_outbox
  WHERE left(topic, length('scrim.room_')) = 'scrim.room_'
), checked AS (
  SELECT kind, published,
    CASE
      WHEN jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN false
      WHEN kind = 'planned' THEN
        payload ?& ARRAY['planId','purpose','clubId','roomName','maps']
        AND payload - ARRAY['planId','purpose','clubId','roomName','maps'] = '{}'::jsonb
        AND jsonb_typeof(payload->'planId') = 'string'
        AND jsonb_typeof(payload->'purpose') = 'string'
        AND jsonb_typeof(payload->'clubId') = 'number'
        AND jsonb_typeof(payload->'roomName') = 'string'
        AND jsonb_typeof(payload->'maps') = 'array'
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(payload->'maps') = 'array'
              THEN payload->'maps' ELSE '[]'::jsonb END
          ) AS m(item)
          WHERE CASE WHEN jsonb_typeof(item) IS DISTINCT FROM 'object' THEN true
            ELSE NOT (
              item ?& ARRAY['key','uid']
              AND item - ARRAY['key','uid'] = '{}'::jsonb
              AND jsonb_typeof(item->'key') = 'string'
              AND jsonb_typeof(item->'uid') = 'string'
            ) END
        )
      WHEN kind = 'ready' THEN
        payload ?& ARRAY['roomPlanId','provider','apiRoomId','internalRoomId','joinAuthorized']
        AND payload - ARRAY['roomPlanId','provider','apiRoomId','internalRoomId','joinAuthorized'] = '{}'::jsonb
        AND jsonb_typeof(payload->'roomPlanId') = 'string'
        AND jsonb_typeof(payload->'provider') = 'string'
        AND jsonb_typeof(payload->'apiRoomId') = 'string'
        AND jsonb_typeof(payload->'internalRoomId') IN ('string','null')
        AND payload->'joinAuthorized' = 'false'::jsonb
      WHEN kind = 'failed' THEN
        payload ?& ARRAY['roomPlanId','message','joinAuthorized']
        AND payload - ARRAY['roomPlanId','message','joinAuthorized'] = '{}'::jsonb
        AND jsonb_typeof(payload->'roomPlanId') = 'string'
        AND payload->'message' = '"Room provisioning requires review"'::jsonb
        AND payload->'joinAuthorized' = 'false'::jsonb
      ELSE false
    END AS conforms
  FROM candidates
), kinds(kind) AS (
  VALUES ('planned'), ('ready'), ('failed'), ('other_room_topic')
)
SELECT kinds.kind,
  count(checked.kind) AS total,
  count(checked.kind) FILTER (WHERE conforms IS NOT TRUE) AS requires_review,
  count(checked.kind) FILTER (WHERE conforms IS NOT TRUE AND published) AS published_requires_review,
  count(checked.kind) FILTER (WHERE conforms IS NOT TRUE AND NOT published) AS unpublished_requires_review
FROM kinds LEFT JOIN checked ON checked.kind = kinds.kind
GROUP BY kinds.kind
ORDER BY kinds.kind;
COMMIT;
