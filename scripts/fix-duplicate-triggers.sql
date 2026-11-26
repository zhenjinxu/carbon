-- Remove duplicate event-system triggers.
--
-- A duplicate here means the same table has two triggers whose names only
-- differ by case (e.g. "trg_event_sync_supplier" and "trg_event_sync_Supplier").
-- One copy is kept and the rest are dropped.
--
-- IMPORTANT: do not read duplicates from "information_schema"."triggers".
-- That view returns one row per (trigger, event), so a legitimate trigger
-- declared as `BEFORE INSERT OR UPDATE OR DELETE` shows up three times under
-- the same name. Grouping it by name reports every multi-event trigger as a
-- duplicate and dropping "the spare" copies drops the single real trigger,
-- which silently removes all `trg_event_sync_*` / `trg_event_after_sync_*`
-- business interceptors. Migration
-- 20261026075138_restore-event-interceptor-triggers.sql restores them when that
-- damage has already happened.

DO $$
DECLARE
    r RECORD;
    trigger_to_keep TEXT;
    trigger_to_drop TEXT;
BEGIN
    FOR r IN
        SELECT
            c.relname AS table_name,
            lower(t.tgname) AS trigger_name_lower,
            array_agg(t.tgname ORDER BY t.tgname) AS trigger_names
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT t.tgisinternal
          AND t.tgname LIKE 'trg_event%'
          AND n.nspname = 'public'
        GROUP BY c.relname, lower(t.tgname)
        HAVING count(*) > 1
    LOOP
        trigger_to_keep := r.trigger_names[1];
        RAISE NOTICE 'Keeping trigger % on table %', trigger_to_keep, r.table_name;

        FOR i IN 2..array_length(r.trigger_names, 1) LOOP
            trigger_to_drop := r.trigger_names[i];
            EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', trigger_to_drop, r.table_name);
            RAISE NOTICE 'Dropped duplicate trigger % on table %', trigger_to_drop, r.table_name;
        END LOOP;
    END LOOP;
END $$;

-- Verify that no duplicate remains. This returns no rows when the table is
-- clean; it must not include multi-event triggers.
SELECT
    c.relname AS table_name,
    lower(t.tgname) AS trigger_name_lower,
    count(*) AS copies
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND t.tgname LIKE 'trg_event%'
  AND n.nspname = 'public'
GROUP BY c.relname, lower(t.tgname)
HAVING count(*) > 1
ORDER BY c.relname;
