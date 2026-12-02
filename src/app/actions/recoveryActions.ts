'use server';

import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { getClientIp } from '@/lib/clientIp';
import { logger } from '@/lib/logger';
import { normalizePhone, toRecoveryE164 } from '@/lib/phone';
import {
  generateRecoveryOtp,
  getRecoveryOtpMaxAttempts,
  getRecoveryOtpTtlSeconds,
  hashRecoveryOtp,
  isRecoveryOtpEnabled,
} from '@/lib/recoveryOtp';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sendWhatsAppOtp } from '@/lib/whatsapp';

const GENERIC_SEND_ERROR =
  "Couldn't send a WhatsApp code. Try again or call the restaurant.";

async function getRequestClientIp(): Promise<string> {
  try {
    return getClientIp(await headers());
  } catch {
    return 'unknown';
  }
}

/** Issue and send a WhatsApp recovery OTP without revealing order existence or logging PII/secrets. */
export async function requestRecoveryOtp(
  phoneInput: string
): Promise<{ success: boolean; error?: string }> {
  if (!isRecoveryOtpEnabled()) {
    return { success: false, error: 'Recovery is unavailable' };
  }

  const phoneLocal = normalizePhone(phoneInput);
  if (!phoneLocal) {
    return { success: false, error: 'Invalid phone' };
  }

  const clientIp = await getRequestClientIp();

  try {
    const id = randomUUID();
    const code = generateRecoveryOtp();
    const hash = hashRecoveryOtp(id, phoneLocal, code);
    const phoneE164 = toRecoveryE164(phoneLocal);

    const { data, error } = await supabaseAdmin.rpc('issue_recovery_otp', {
      p_id: id,
      p_phone_local: phoneLocal,
      p_phone_e164: phoneE164,
      p_code_hash: hash,
      p_request_ip: clientIp,
      p_ttl_seconds: getRecoveryOtpTtlSeconds(),
      p_max_attempts: getRecoveryOtpMaxAttempts(),
    });

    if (error) {
      logger.error('[recovery] Failed to issue recovery OTP', {
        code: error.code ?? 'rpc_error',
      });
      return { success: false, error: GENERIC_SEND_ERROR };
    }

    if (data !== 'ok') {
      return { success: false, error: 'Too many attempts. Try again later.' };
    }

    const sendResult = await sendWhatsAppOtp(phoneE164, code);
    if (sendResult.status !== 'sent') {
      logger.error('[recovery] WhatsApp OTP delivery failed', {
        status: sendResult.status,
        statusCode: sendResult.statusCode,
      });
      return { success: false, error: GENERIC_SEND_ERROR };
    }

    return { success: true };
  } catch {
    logger.error('[recovery] Unexpected error requesting recovery OTP');
    return { success: false, error: GENERIC_SEND_ERROR };
  }
}
