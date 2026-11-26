-- The audit helper calls insert_audit_log_batch with a JSON array (p_entries:
-- Json[]), and the generated database types expect the jsonb[] overload. A
-- stray jsonb overload made PostgREST unable to choose, so every audit insert
-- failed with "Could not choose the best candidate function".
DROP FUNCTION IF EXISTS public.insert_audit_log_batch(text, jsonb);
