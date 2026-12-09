-- Usage is written only by the process-note function (service role).
-- Clients keep the "Users can read own token usage" SELECT policy.
DROP POLICY "Users can upsert own token usage" ON token_usage;
DROP POLICY "Users can update own token usage" ON token_usage;

ALTER TABLE token_usage ADD COLUMN request_count INTEGER NOT NULL DEFAULT 0;

-- Atomic upsert-and-increment, so concurrent requests cannot slip past the daily limit.
CREATE FUNCTION record_note_usage(
  p_user_id UUID,
  p_period TEXT,
  p_requests INTEGER,
  p_input_tokens INTEGER,
  p_output_tokens INTEGER
) RETURNS INTEGER
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO token_usage (user_id, period, request_count, input_tokens, output_tokens)
  VALUES (p_user_id, p_period, p_requests, p_input_tokens, p_output_tokens)
  ON CONFLICT (user_id, period) DO UPDATE SET
    request_count = token_usage.request_count + EXCLUDED.request_count,
    input_tokens  = token_usage.input_tokens + EXCLUDED.input_tokens,
    output_tokens = token_usage.output_tokens + EXCLUDED.output_tokens,
    updated_at    = now()
  RETURNING request_count;
$$;

REVOKE EXECUTE ON FUNCTION record_note_usage(UUID, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_note_usage(UUID, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
