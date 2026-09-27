#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

console.log('--- RestoLoop Clone Rename Verification ---');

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
if (process.env.STRICT_CLONE_CHECK === 'true' && isTemplateDefault) {
  console.error('\n❌ STRICT_CLONE_CHECK failed: template defaults detected for production clone deployment.');
  process.exit(1);
}

console.log('\n✅ Clone target names inspected successfully.');
if (isTemplateDefault) {
  console.log('ℹ️  Current state: Template defaults active. Customize before publishing production clone (see docs/DEPLOY-CHECKLIST.md).');
} else {
  console.log('ℹ️  Current state: Custom clone names configured.');
}
