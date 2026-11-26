DO $$
DECLARE
  v_def TEXT;
  v_new TEXT;
BEGIN
  v_def := pg_get_viewdef('public.jobs'::regclass);
  IF v_def ILIKE '%mrpCheckStatus%' THEN
    RAISE NOTICE 'jobs view already exposes mrpCheckStatus';
    RETURN;
  END IF;

  v_new := replace(
    v_def,
    'qo."quoteId" AS "quoteReadableId"',
    'qo."quoteId" AS "quoteReadableId", j."mrpCheckStatus", j."mrpCheckMessage", j."mrpCheckedAt"'
  );

  IF v_new = v_def THEN
    RAISE EXCEPTION 'anchor column not found in jobs view';
  END IF;

  EXECUTE 'CREATE OR REPLACE VIEW "public"."jobs" AS ' || v_new;
END $$;

select pg_get_viewdef('public.jobs'::regclass) ilike '%mrpCheckStatus%' as patched;
