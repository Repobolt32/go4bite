import { describe, it, expect } from 'vitest';
import { slugify, assertSlug, renamePackageJson, renameStringsXml, composeCloneEnv, shouldSkipCopy, shouldSkipCopyPath, isSensitiveKeyFile, resolveCloneSupabase, isValidSupabaseUrl, isValidSupabaseKey } from '../../../../scripts/lib/clone-lib.mjs';

const LEGACY_JWT = role => {
  const payload = Buffer.from(JSON.stringify({ role })).toString('base64url');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;
};

describe('slugify/assertSlug', () => {
  it('slugifies', () => expect(slugify('Spice Garden')).toBe('spice-garden'));
  it('rejects bad slugs', () => {
    expect(() => assertSlug('Bad Slug!')).toThrow();
    expect(() => assertSlug('ab')).toThrow();
    expect(() => assertSlug('spice-garden')).not.toThrow();
  });
});

describe('renamePackageJson', () => {
  const pkg = { name: 'Resto', build: { appId: 'com.Resto.dashboard', productName: 'Resto Dashboard', win: {} }, scripts: { dev: 'next dev' } };
  it('rewrites name/appId/productName and keeps everything else', () => {
    const out = renamePackageJson(pkg, 'spice-garden', 'Spice Garden');
    expect(out.name).toBe('go4bite-spice-garden');
    expect(out.build.appId).toBe('com.spicegarden.dashboard');
    expect(out.build.productName).toBe('Spice Garden Dashboard');
    expect(out.build.win).toEqual({});
    expect(out.scripts.dev).toBe('next dev');
  });
});

describe('renameStringsXml', () => {
  it('renames both labels and XML-escapes', () => {
    const xml = '<string name="app_name">Resto Rider</string>\n<string name="title_activity_main">Resto Rider</string>';
    const out = renameStringsXml(xml, 'Biryani & Co Rider');
    expect(out).toContain('<string name="app_name">Biryani &amp; Co Rider</string>');
    expect(out).toContain('<string name="title_activity_main">Biryani &amp; Co Rider</string>');
  });
});

describe('resolveCloneSupabase', () => {
  const env = {
    CLONE_SUPABASE_URL: 'https://abcdefghijklm.supabase.co',
    CLONE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abcdefghijklmnop',
    CLONE_SUPABASE_SECRET_KEY: 'sb_secret_abcdefghijklmnop',
  };
  it('resolves CLONE_* values from the environment', () => {
    expect(resolveCloneSupabase({ slug: 'spice-garden' }, env)).toEqual({
      supabaseUrl: env.CLONE_SUPABASE_URL,
      supabasePublishableKey: env.CLONE_SUPABASE_PUBLISHABLE_KEY,
      supabaseSecretKey: env.CLONE_SUPABASE_SECRET_KEY,
    });
  });
  it('lists every missing CLONE_* variable', () => {
    expect(() => resolveCloneSupabase({ slug: 'spice-garden' }, {})).toThrow(
      /CLONE_SUPABASE_URL, CLONE_SUPABASE_PUBLISHABLE_KEY, CLONE_SUPABASE_SECRET_KEY/
    );
  });
  it('rejects a non-supabase URL', () => {
    expect(() => resolveCloneSupabase({}, { ...env, CLONE_SUPABASE_URL: 'https://example.com' })).toThrow(/CLONE_SUPABASE_URL/);
    expect(() => resolveCloneSupabase({}, { ...env, CLONE_SUPABASE_URL: 'http://abc.supabase.co' })).toThrow(/CLONE_SUPABASE_URL/);
  });
});

describe('Supabase key shape', () => {
  it('accepts new-style keys', () => {
    expect(isValidSupabaseKey('sb_publishable_abcdefghijklmnop', 'publishable')).toBe(true);
    expect(isValidSupabaseKey('sb_secret_abcdefghijklmnop', 'secret')).toBe(true);
  });
  it('accepts legacy JWT roles', () => {
    expect(isValidSupabaseKey(LEGACY_JWT('anon'), 'publishable')).toBe(true);
    expect(isValidSupabaseKey(LEGACY_JWT('service_role'), 'secret')).toBe(true);
  });
  it('rejects swapped or placeholder keys', () => {
    expect(isValidSupabaseKey('sb_secret_abcdefghijklmnop', 'publishable')).toBe(false);
    expect(isValidSupabaseKey('sb_publishable_abcdefghijklmnop', 'secret')).toBe(false);
    expect(isValidSupabaseKey(LEGACY_JWT('service_role'), 'publishable')).toBe(false);
    expect(isValidSupabaseKey('your-publishable-key', 'publishable')).toBe(false);
  });
  it('validates the project URL', () => {
    expect(isValidSupabaseUrl('https://abc.supabase.co')).toBe(true);
    expect(isValidSupabaseUrl('https://abc.supabase.co/')).toBe(true);
    expect(isValidSupabaseUrl('https://abc.example.com')).toBe(false);
    expect(isValidSupabaseUrl('http://abc.supabase.co')).toBe(false);
  });
});

describe('composeCloneEnv', () => {
  const base = [
    'NEXT_PUBLIC_RESTO_NAME=Resto', 'ADMIN_PASSWORD=admin-password-here',
    'JWT_SECRET=base-jwt', 'CRON_SECRET=base-cron',
    'NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_old', 'RAZORPAY_KEY_ID=rzp_test_old',
    'SUPABASE_ACCESS_TOKEN=tpl-access-token', 'SUPABASE_DB_PASSWORD=tpl-db-password',
    'SUPABASE_DB_URL=postgresql://tpl-db', 'CENTRAL_SUPABASE_SERVICE_ROLE_KEY=tpl-central-key',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY=tpl-anon', 'SUPABASE_SERVICE_ROLE_KEY=tpl-service',
    'SETUP_TOKEN=tpl-setup', 'SETUP_TOKEN=tpl-setup-duplicate',
    'GEMINI_API_KEY=tpl-gemini', 'GOOGLE_CLOUD_PROJECT=tpl-project',
    'TAVILY_API_KEY=tpl-tavily', 'CONTEXT7_API_KEY=tpl-context7',
    'FCM_PROJECT_ID=tpl-fcm', 'FCM_CLIENT_EMAIL=tpl@fcm', 'FCM_PRIVATE_KEY=tpl-fcm-key',
    'VAPID_PRIVATE_KEY=tpl-vapid', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY=tpl-vapid-public',
    'NEXT_PUBLIC_NATIVE_PUSH_ENABLED=true',
    'NEXT_PUBLIC_LICENSE_URL=https://license.supabase.co',
    'CAPACITOR_SERVER_URL=https://old.vercel.app',
  ].join('\n');
  const input = {
    slug: 'spice-garden', name: 'Spice Garden', tagline: 'Fresh', city: 'Pune', phone: '+919812345678',
    lat: 18.52, lng: 73.85, radiusKm: 7, trialDays: 7, adminPassword: 'pw-12345678',
    supabaseUrl: 'https://abc.supabase.co', supabasePublishableKey: 'pub', supabaseSecretKey: 'sec',
    deployUrl: 'https://spice-garden.vercel.app',
  };
  it('overrides restaurant keys, regenerates secrets, clears stale razorpay + URLs', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'new-jwt', cronSecret: 'new-cron' });
    expect(out).toContain('NEXT_PUBLIC_RESTO_NAME=Spice Garden');
    expect(out).toContain('NEXT_PUBLIC_RESTO_ID=spice-garden');
    expect(out).toContain('JWT_SECRET=new-jwt');
    expect(out).toContain('NEXT_PUBLIC_RAZORPAY_KEY_ID=');
    expect(out).not.toContain('rzp_test_old');
    expect(out).toContain('CAPACITOR_SERVER_URL=https://spice-garden.vercel.app');
    expect(out).toContain('NEXT_PUBLIC_CAPACITOR_SERVER_URL=https://spice-garden.vercel.app');
    expect(out).toContain('NEXT_PUBLIC_LICENSE_URL=https://license.supabase.co');
    expect(out).toContain('SUPABASE_SECRET_KEY=sec');
  });
  it('keeps razorpay when provided', () => {
    const out = composeCloneEnv(base, { ...input, razorpayKeyId: 'rzp_live_new', razorpayKeySecret: 's' }, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_new');
  });
  it('keeps server and browser maps keys separate', () => {
    const out = composeCloneEnv(base, { ...input, mapsKey: 'server-key', browserMapsKey: 'browser-key' }, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('GOOGLE_MAPS_API_KEY=server-key');
    expect(out).toContain('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=browser-key');
  });
  it('never writes the server maps key into the public env', () => {
    const out = composeCloneEnv(base, { ...input, mapsKey: 'server-key' }, { jwtSecret: 'j', cronSecret: 'c' });
    const publicLine = out.split('\n').find(l => l.startsWith('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY='));
    expect(publicLine).toBe('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=');
    expect(out).not.toContain('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=server-key');
  });
  it('enables COD for trial clones by default', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_ENABLE_COD=true');
  });
  it('honours an explicit COD opt-out', () => {
    const out = composeCloneEnv(base, { ...input, enableCod: false }, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_ENABLE_COD=false');
  });
  it('writes the primary and legacy Supabase aliases from the clone credentials', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co');
    expect(out).toContain('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=pub');
    expect(out).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY=pub');
    expect(out).toContain('SUPABASE_SECRET_KEY=sec');
    expect(out).toContain('SUPABASE_SERVICE_ROLE_KEY=sec');
    expect(out).not.toContain('tpl-anon');
    expect(out).not.toContain('tpl-service');
  });
  it('clears template-only secrets and onboarding credentials', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'j', cronSecret: 'c' });
    const cleared = [
      'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'SUPABASE_DB_URL',
      'CENTRAL_SUPABASE_SERVICE_ROLE_KEY', 'SETUP_TOKEN', 'GEMINI_API_KEY',
      'GOOGLE_CLOUD_PROJECT', 'TAVILY_API_KEY', 'CONTEXT7_API_KEY',
      'FCM_PROJECT_ID', 'FCM_CLIENT_EMAIL', 'FCM_PRIVATE_KEY',
      'VAPID_PRIVATE_KEY', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'NEXT_PUBLIC_NATIVE_PUSH_ENABLED',
    ];
    for (const key of cleared) {
      const line = out.split('\n').find(l => l.startsWith(`${key}=`));
      expect(line, key).toBe(`${key}=`);
    }
    expect(out).toContain('PUSH_VAPID_SUBJECT=mailto:admin@example.com');
    expect(out).not.toContain('tpl-');
  });
  it('replaces every duplicate key and keeps a single line', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out.match(/^SETUP_TOKEN=/gm)).toHaveLength(1);
    expect(out).not.toContain('tpl-setup');
  });
  it('never writes literal undefined or null', () => {
    const out = composeCloneEnv('', {}, {});
    expect(out).not.toMatch(/=(?:undefined|null)\b/);
  });
  it('derives the owner WhatsApp number from the restaurant phone', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_OWNER_WA_NUMBER=919812345678');
  });
});

describe('shouldSkipCopy', () => {
  it('skips build/vendor dirs', () => {
    expect(shouldSkipCopy('node_modules')).toBe(true);
    expect(shouldSkipCopy('.next')).toBe(true);
    expect(shouldSkipCopy('.git')).toBe(true);
    expect(shouldSkipCopy('release')).toBe(true);
    expect(shouldSkipCopy('onboarding')).toBe(true);
    expect(shouldSkipCopy('redirect-app')).toBe(true);
    expect(shouldSkipCopy('src')).toBe(false);
  });
});

describe('sensitive signing artifacts', () => {
  it('detects keystore/password files by basename', () => {
    expect(isSensitiveKeyFile('release.keystore')).toBe(true);
    expect(isSensitiveKeyFile('release.keystore.password.txt')).toBe(true);
    expect(isSensitiveKeyFile('upload.p12')).toBe(true);
    expect(isSensitiveKeyFile('upload.jks')).toBe(true);
    expect(isSensitiveKeyFile('upload.pfx')).toBe(true);
    expect(isSensitiveKeyFile('README.md')).toBe(false);
  });

  it('skips signing artifacts anywhere in the tree', () => {
    expect(shouldSkipCopyPath('android/release.keystore')).toBe(true);
    expect(shouldSkipCopyPath('android/release.keystore.password.txt')).toBe(true);
    expect(shouldSkipCopyPath('android/app/upload.p12')).toBe(true);
    expect(shouldSkipCopyPath('src/key.pfx')).toBe(true);
    expect(shouldSkipCopyPath('android\\release.keystore')).toBe(true);
  });

  it('keeps the existing directory and Android build exclusions', () => {
    expect(shouldSkipCopyPath('node_modules')).toBe(true);
    expect(shouldSkipCopyPath('android/.gradle/cache')).toBe(true);
    expect(shouldSkipCopyPath('android/app/build/outputs/apk/app-debug.apk')).toBe(true);
    expect(shouldSkipCopyPath('android/app/src/main/AndroidManifest.xml')).toBe(false);
  });
});
