-- Preserve PostgreSQL NUMERIC precision before JSON reaches JavaScript.
-- Old JSONB evidence is untouched and can be normalized through this function on read.
CREATE FUNCTION "accounting_decimal_snapshot"(row_value jsonb, relation regclass) RETURNS jsonb LANGUAGE sql STABLE STRICT AS $$
  SELECT jsonb_object_agg(e.key, CASE
    WHEN a.atttypid = 'numeric'::regtype AND jsonb_typeof(e.value) = 'number'
    THEN to_jsonb(e.value #>> '{}') ELSE e.value END)
  FROM jsonb_each(row_value) e
  LEFT JOIN pg_attribute a ON a.attrelid = relation AND a.attname = e.key AND NOT a.attisdropped;
$$;

CREATE OR REPLACE FUNCTION "accounting_capture_source_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior jsonb; following jsonb; row_value jsonb; event_date date;
BEGIN
  IF TG_OP <> 'INSERT' THEN prior := accounting_decimal_snapshot(to_jsonb(OLD),TG_RELID); END IF;
  IF TG_OP <> 'DELETE' THEN following := accounting_decimal_snapshot(to_jsonb(NEW),TG_RELID); END IF;
  IF TG_OP = 'UPDATE' AND prior IS NOT DISTINCT FROM following THEN RETURN NEW; END IF;
  row_value := COALESCE(following,prior);
  IF TG_OP = 'INSERT' THEN
    event_date := COALESCE(row_value->>'businessDate',row_value->>'paymentDate',row_value->>'transactionDate',row_value->>'returnDate',row_value->>'receivedOn',row_value->>'recognitionDate')::date;
  END IF;
  event_date := COALESCE(event_date,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Beirut')::date);
  INSERT INTO accounting_source_changes (id,"transactionId","sourceType","sourceId",operation,before,after,"businessDate")
  VALUES (gen_random_uuid(),txid_current()::text,TG_TABLE_NAME,row_value->>'id',TG_OP,prior,following,event_date);
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
