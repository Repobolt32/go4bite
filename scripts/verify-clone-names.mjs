#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { isValidSupabaseKey, isValidSupabaseUrl } from './lib/clone-lib.mjs';

const root = process.cwd();
const PLACEHOLDER = /<RESTO|admin-password-here|^undefined$|^null$|^your-/i;
const URL_PLACEHOLDER = /your-|example|placeholder/i;

console.log('--- go4bite Clone Rename Verification ---');

// 1. package.json
const pkgPath = path.join(root, 'package.json');
let pkg;
try {
  pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
} catch (e) {
  console.error('❌ Failed to read package.json:', e.message);
  process.exit(1);
}

const pkgName = pkg.name || '';
const appId = pkg.build?.appId || '';
const productName = pkg.build?.productName || '';

console.log(`• package.json name:          "${pkgName}"`);
console.log(`• Electron build.appId:       "${appId}"`);
console.log(`• Electron build.productName: "${productName}"`);

// 2. Android strings.xml
const stringsPath = path.join(root, 'android/app/src/main/res/values/strings.xml');
let appName = null;
if (fs.existsSync(stringsPath)) {
  const content = fs.readFileSync(stringsPath, 'utf8');
  const match = content.match(/<string name="app_name">(.*?)<\/string>/);
  appName = match ? match[1] : null;
  console.log(`• Android strings.xml app_name: "${appName ?? 'NOT FOUND'}"`);
} else {
  console.log('• Android strings.xml: (not found / skipped)');
}

// 3. Validation summary
const isTemplateDefault = pkgName === 'Resto' || appId === 'com.Resto.dashboard' || appName === 'Resto Rider';

// 4. .env sanity (onboarding pipeline, spec §7)
function readEnv(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const i = trimmed.indexOf('=');
    env[trimmed.slice(0, i).trim()] = trimmed.slice(i + 1).trim();
  }
  return env;
}

function validateEnv(env) {
  const problems = [];
  const need = [
    'NEXT_PUBLIC_RESTO_NAME',
    'NEXT_PUBLIC_RESTO_ID',
    'NEXT_PUBLIC_RESTO_LAT',
    'NEXT_PUBLIC_RESTO_LNG',
    'ADMIN_PASSWORD',
    'JWT_SECRET',
    'CRON_SECRET',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
  ];
  for (const key of need) {
    if (!env[key]) problems.push(`${key} missing`);
    else if (PLACEHOLDER.test(env[key])) problems.push(`${key} is a placeholder`);
  }
  const has = key => Boolean(env[key]) && !PLACEHOLDER.test(env[key]);
  if (has('NEXT_PUBLIC_RESTO_ID') && !/^[a-z0-9-]{3,40}$/.test(env.NEXT_PUBLIC_RESTO_ID)) {
    problems.push('NEXT_PUBLIC_RESTO_ID not slug-shaped');
  }
  if (has('NEXT_PUBLIC_RESTO_LAT')) {
    const lat = Number(env.NEXT_PUBLIC_RESTO_LAT);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) problems.push('NEXT_PUBLIC_RESTO_LAT out of range');
  }
  if (has('NEXT_PUBLIC_RESTO_LNG')) {
    const lng = Number(env.NEXT_PUBLIC_RESTO_LNG);
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) problems.push('NEXT_PUBLIC_RESTO_LNG out of range');
  }
  if (has('ADMIN_PASSWORD') && env.ADMIN_PASSWORD.length < 8) {
    problems.push('ADMIN_PASSWORD shorter than 8 characters');
  }
  if (has('NEXT_PUBLIC_SUPABASE_URL') && (!isValidSupabaseUrl(env.NEXT_PUBLIC_SUPABASE_URL) || URL_PLACEHOLDER.test(env.NEXT_PUBLIC_SUPABASE_URL))) {
    problems.push('NEXT_PUBLIC_SUPABASE_URL must be https://<ref>.supabase.co');
  }
  if (has('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') && !isValidSupabaseKey(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'publishable')) {
    problems.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY looks invalid');
  }
  if (has('SUPABASE_SECRET_KEY') && !isValidSupabaseKey(env.SUPABASE_SECRET_KEY, 'secret')) {
    problems.push('SUPABASE_SECRET_KEY looks invalid');
  }
  return problems;
}

const envPath = path.join(root, '.env');
const envProblems = fs.existsSync(envPath) ? validateEnv(readEnv(envPath)) : ['.env not found'];
console.log(`• .env: ${envProblems.length ? '❌ ' + envProblems.join('; ') : 'OK'}`);

if (envProblems.length > 0) {
  console.error('\n❌ Clone .env verification failed:');
  for (const problem of envProblems) console.error(`  - ${problem}`);
  process.exit(1);
}

if (process.env.STRICT_CLONE_CHECK === 'true' && isTemplateDefault) {
  console.error('\n❌ STRICT_CLONE_CHECK failed: template defaults detected');
  process.exit(1);
}

console.log('\n✅ Clone target names inspected successfully.');
if (isTemplateDefault) {
  console.log('ℹ️  Current state: Template defaults active. Customize before publishing production clone (see docs/DEPLOY-CHECKLIST.md).');
} else {
  console.log('ℹ️  Current state: Custom clone names configured.');
}
