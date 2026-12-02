-- WhatsApp Order Recovery: OTP storage, rate limits, and atomic verification RPCs.
-- Restaurant-neutral: no per-restaurant values.

CREATE TABLE IF NOT EXISTS public.recovery_otps (
  id            UUID PRIMARY KEY,
  phone_local   TEXT NOT NULL CHECK (phone_local ~ '^[0-9]{10}$'),
  phone_e164    TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 3,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  request_ip    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recovery_otps_phone_created
  ON public.recovery_otps(phone_local, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recovery_otps_ip_created
  ON public.recovery_otps(request_ip, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recovery_otps_expires
  ON public.recovery_otps(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recovery_otps_pending_phone
  ON public.recovery_otps(phone_local) WHERE consumed_at IS NULL;

ALTER TABLE public.recovery_otps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.recovery_otps FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.recovery_otps TO service_role;

-- 1. Issue a new recovery OTP with per-phone advisory lock, rate limits, and prior-code invalidation
CREATE OR REPLACE FUNCTION public.issue_recovery_otp(
  p_id UUID,
  p_phone_local TEXT,
  p_phone_e164 TEXT,
  p_code_hash TEXT,
  p_request_ip TEXT,
  p_ttl_seconds INTEGER DEFAULT 300,
  p_max_attempts INTEGER DEFAULT 3
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone_count INTEGER;
  v_ip_count INTEGER;
  v_ip TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_phone_local));

  SELECT COUNT(*)::INTEGER
    INTO v_phone_count
    FROM public.recovery_otps
   WHERE phone_local = p_phone_local
     AND created_at > now() - interval '15 minutes';

  IF v_phone_count >= 3 THEN
    RETURN 'phone_rate_limited';
  END IF;

  v_ip := NULLIF(btrim(p_request_ip), '');
  IF v_ip IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER
      INTO v_ip_count
      FROM public.recovery_otps
     WHERE request_ip = v_ip
       AND created_at > now() - interval '1 hour';

    IF v_ip_count >= 10 THEN
      RETURN 'ip_rate_limited';
    END IF;
  END IF;

  UPDATE public.recovery_otps
     SET consumed_at = now()
   WHERE phone_local = p_phone_local
     AND consumed_at IS NULL;

  INSERT INTO public.recovery_otps (
    id,
    phone_local,
    phone_e164,
    code_hash,
    max_attempts,
    expires_at,
    request_ip
  ) VALUES (
    p_id,
    p_phone_local,
    p_phone_e164,
    p_code_hash,
    COALESCE(p_max_attempts, 3),
    now() + make_interval(secs => COALESCE(p_ttl_seconds, 300)),
    v_ip
  );

  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.issue_recovery_otp(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_recovery_otp(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER)
  TO service_role;

-- 2. Fetch the active pending recovery OTP for a phone number
CREATE OR REPLACE FUNCTION public.get_pending_recovery_otp(
  p_phone_local TEXT
) RETURNS TABLE (
  id UUID,
  code_hash TEXT,
  attempts INTEGER,
  max_attempts INTEGER,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  SELECT r.id, r.code_hash, r.attempts, r.max_attempts, r.expires_at
    FROM public.recovery_otps r
   WHERE r.phone_local = p_phone_local
     AND r.consumed_at IS NULL
   ORDER BY r.created_at DESC
   LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pending_recovery_otp(TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pending_recovery_otp(TEXT)
  TO service_role;

-- 3. Record a failed verification attempt and lock once max_attempts is reached
CREATE OR REPLACE FUNCTION public.record_recovery_otp_failure(
  p_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.recovery_otps
     SET attempts = attempts + 1,
         consumed_at = CASE
           WHEN attempts + 1 >= max_attempts THEN now()
           ELSE NULL
         END
   WHERE id = p_id
     AND consumed_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.record_recovery_otp_failure(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_recovery_otp_failure(UUID)
  TO service_role;

-- 4. Atomically consume a valid, unconsumed, unexpired, non-locked OTP
CREATE OR REPLACE FUNCTION public.consume_recovery_otp(
  p_id UUID
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.recovery_otps
     SET consumed_at = now()
   WHERE id = p_id
     AND consumed_at IS NULL
     AND expires_at > now()
     AND attempts < max_attempts;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN (v_count > 0);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_recovery_otp(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_recovery_otp(UUID)
  TO service_role;
