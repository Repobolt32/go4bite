import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Database } from '@/types/database.types';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required env var ${name}. Supabase client cannot be created. ` +
        'Check .env / deployment environment configuration.'
    );
  }
  return value;
}

function getServiceKey(): string {
  return (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    requireEnv('SUPABASE_SECRET_KEY')
  );
}

function makeAdminClient(): SupabaseClient<Database> {
  return createClient<Database>(requireEnv('NEXT_PUBLIC_SUPABASE_URL'), getServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Use this client ONLY in Server Actions or API routes.
 * It bypasses Row Level Security (RLS).
 */
export const supabaseAdmin: SupabaseClient<Database> = new Proxy(
  {} as SupabaseClient<Database>,
  {
    get(_target, prop, receiver) {
      const client = makeAdminClient();
      const value = Reflect.get(client as object, prop, receiver);
      return typeof value === 'function' ? value.bind(client) : value;
    },
  }
);
