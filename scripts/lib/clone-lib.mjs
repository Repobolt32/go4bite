import crypto from 'node:crypto';

const SLUG_RE = /^[a-z0-9-]{3,40}$/;
const SUPABASE_URL_RE = /^https:\/\/[a-z0-9_-]+\.supabase\.co\/?$/i;
const SKIP = new Set([
  'node_modules', '.next', '.git', 'release', 'onboarding', 'coverage', '.chrome-profile',
  '.planning', 'redirect-app', '.vercel', '.next-drill', '.next-keyless', 'test-results',
  'playwright-report', 'artifacts', 'out', 'ref', '.worktrees', '.superpowers', '.kiro',
  '.tavily', '.agents', '.claude', '.opencode',
]);

const CLONE_SUPABASE_ENV = {
  supabaseUrl: 'CLONE_SUPABASE_URL',
  supabasePublishableKey: 'CLONE_SUPABASE_PUBLISHABLE_KEY',
  supabaseSecretKey: 'CLONE_SUPABASE_SECRET_KEY',
};

export function isValidSupabaseUrl(value) {
  return typeof value === 'string' && SUPABASE_URL_RE.test(value.trim());
}

function jwtRole(key) {
  if (!key.startsWith('eyJ')) return null;
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

export function isValidSupabaseKey(value, kind) {
  if (typeof value !== 'string') return false;
  const key = value.trim();
  if (key.length < 20) return false;
  if (kind === 'publishable') return key.startsWith('sb_publishable_') || jwtRole(key) === 'anon';
  if (kind === 'secret') return key.startsWith('sb_secret_') || jwtRole(key) === 'service_role';
  return false;
}

export function resolveCloneSupabase(input, env = process.env) {
  const missing = [];
  const resolved = {};
  for (const [field, name] of Object.entries(CLONE_SUPABASE_ENV)) {
    const value = typeof env?.[name] === 'string' ? env[name].trim() : '';
    if (!value) missing.push(name);
    else resolved[field] = value;
  }
  if (missing.length) {
    const slug = input?.slug ?? '<slug>';
    throw new Error(
      `Missing clone Supabase credentials: ${missing.join(', ')}.\n` +
      `onboarding/${slug}.json is sanitized and never contains credentials. ` +
      `Set them in the environment before cloning, e.g.:\n` +
      `  CLONE_SUPABASE_URL=https://<ref>.supabase.co CLONE_SUPABASE_PUBLISHABLE_KEY=<key> CLONE_SUPABASE_SECRET_KEY=<key> npm run clone -- ${slug}`
    );
  }
  if (!isValidSupabaseUrl(resolved.supabaseUrl)) {
    throw new Error(`Invalid CLONE_SUPABASE_URL "${resolved.supabaseUrl}" (expected https://<ref>.supabase.co).`);
  }
  return resolved;
}

export function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export function assertSlug(slug) {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid slug "${slug}" (expected ^[a-z0-9-]{3,40}$)`);
  return slug;
}

export function shouldSkipCopy(entryName) {
  return SKIP.has(entryName);
}

/** Signing material must never be copied into a clone or committed. */
export function isSensitiveKeyFile(fileName) {
  const base = String(fileName).toLowerCase();
  return /\.(keystore|p12|jks|pfx)$/.test(base) || /keystore.*password/.test(base);
}

export function shouldSkipCopyPath(relPath) {
  const parts = String(relPath).split(/[\\/]+/).filter((part) => part && part !== '.');
  if (!parts.length) return false;
  if (shouldSkipCopy(parts[0])) return true;
  if (parts[0] === 'android' && parts[1] === '.gradle') return true;
  if (parts[0] === 'android' && parts[1] === 'app' && parts[2] === 'build') return true;
  return isSensitiveKeyFile(parts[parts.length - 1]);
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renamePackageJson(pkg, slug, restoName) {
  const out = JSON.parse(JSON.stringify(pkg));
  out.name = `go4bite-${slug}`;
  if (out.build) {
    out.build.appId = `com.${slug.replace(/-/g, '')}.dashboard`;
    out.build.productName = `${restoName} Dashboard`;
  }
  return out;
}

export function renameElectronPackage(pkg, slug) {
  const out = JSON.parse(JSON.stringify(pkg));
  out.name = `${slug}-dashboard`;
  return out;
}

export function renameStringsXml(xml, riderLabel) {
  const esc = xmlEscape(riderLabel);
  return xml
    .replace(/(<string name="app_name">)(.*?)(<\/string>)/, `$1${esc}$3`)
    .replace(/(<string name="title_activity_main">)(.*?)(<\/string>)/, `$1${esc}$3`);
}

function setLine(lines, key, value) {
  const line = `${key}=${value === undefined || value === null ? '' : String(value)}`;
  let found = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trimStart().startsWith(`${key}=`)) {
      if (!found) {
        lines[i] = line;
        found = true;
      } else {
        lines.splice(i, 1);
      }
    }
  }
  if (!found) lines.push(line);
}

export function composeCloneEnv(baseContent, input, generated) {
  const lines = String(baseContent).split(/\r?\n/);
  const host = input.deployUrl ? input.deployUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
  setLine(lines, 'NEXT_PUBLIC_RESTO_NAME', input.name);
  setLine(lines, 'NEXT_PUBLIC_RESTO_TAGLINE', input.tagline);
  setLine(lines, 'NEXT_PUBLIC_RESTO_CITY', input.city);
  setLine(lines, 'NEXT_PUBLIC_RESTO_PHONE', input.phone);
  setLine(lines, 'NEXT_PUBLIC_RESTO_LAT', input.lat);
  setLine(lines, 'NEXT_PUBLIC_RESTO_LNG', input.lng);
  setLine(lines, 'NEXT_PUBLIC_RESTO_ID', input.slug);
  setLine(lines, 'NEXT_PUBLIC_ALLOWED_ORIGINS', host);
  setLine(lines, 'NEXT_PUBLIC_OWNER_WA_NUMBER', String(input.phone ?? '').replace(/^\+/, ''));
  setLine(lines, 'ADMIN_PASSWORD', input.adminPassword);
  setLine(lines, 'NEXT_PUBLIC_SUPABASE_URL', input.supabaseUrl);
  setLine(lines, 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', input.supabasePublishableKey);
  setLine(lines, 'SUPABASE_SECRET_KEY', input.supabaseSecretKey);
  setLine(lines, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', input.supabasePublishableKey);
  setLine(lines, 'SUPABASE_SERVICE_ROLE_KEY', input.supabaseSecretKey);
  setLine(lines, 'JWT_SECRET', generated.jwtSecret);
  setLine(lines, 'CRON_SECRET', generated.cronSecret);
  setLine(lines, 'NEXT_PUBLIC_ENABLE_COD', input.enableCod === false ? 'false' : 'true');
  setLine(lines, 'CAPACITOR_SERVER_URL', input.deployUrl ?? '');
  setLine(lines, 'NEXT_PUBLIC_CAPACITOR_SERVER_URL', input.deployUrl ?? '');
  setLine(lines, 'ELECTRON_SERVER_URL', input.deployUrl ?? 'http://localhost:3000');
  setLine(lines, 'NEXT_PUBLIC_RAZORPAY_KEY_ID', input.razorpayKeyId ?? '');
  setLine(lines, 'RAZORPAY_KEY_ID', input.razorpayKeyId ?? '');
  setLine(lines, 'RAZORPAY_KEY_SECRET', input.razorpayKeySecret ?? '');
  setLine(lines, 'RAZORPAY_WEBHOOK_SECRET', input.razorpayWebhookSecret ?? '');
  setLine(lines, 'GOOGLE_MAPS_API_KEY', input.mapsKey ?? '');
  setLine(lines, 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', input.browserMapsKey ?? '');

  for (const key of [
    'SUPABASE_ACCESS_TOKEN',
    'SUPABASE_DB_PASSWORD',
    'SUPABASE_DB_URL',
    'CENTRAL_SUPABASE_SERVICE_ROLE_KEY',
    'SETUP_TOKEN',
    'GEMINI_API_KEY',
    'GEMINI_MENU_MODEL',
    'GOOGLE_GENAI_USE_VERTEXAI',
    'GOOGLE_CLOUD_PROJECT',
    'GOOGLE_CLOUD_LOCATION',
    'TAVILY_API_KEY',
    'CONTEXT7_API_KEY',
    'FCM_PROJECT_ID',
    'FCM_CLIENT_EMAIL',
    'FCM_PRIVATE_KEY',
    'VAPID_PRIVATE_KEY',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    'NEXT_PUBLIC_NATIVE_PUSH_ENABLED',
    'CLONE_SUPABASE_URL',
    'CLONE_SUPABASE_PUBLISHABLE_KEY',
    'CLONE_SUPABASE_SECRET_KEY',
    'CLONE_ADMIN_PASSWORD',
  ]) {
    setLine(lines, key, '');
  }
  setLine(lines, 'PUSH_VAPID_SUBJECT', 'mailto:admin@example.com');
  return lines.join('\n');
}

export function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}
