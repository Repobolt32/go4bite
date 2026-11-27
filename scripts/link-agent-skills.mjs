import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = path.join(root, '.agents', 'skills');
const target = path.join(root, '.claude', 'skills');

if (!fs.existsSync(source)) {
  console.error('[skills:link] missing .agents/skills');
  process.exit(1);
}

fs.mkdirSync(target, { recursive: true });

const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

// Skills that conflict with Claude Code's native routing; keep them for other agents.
const SKIP = new Set(['intelligent-routing']);

let linked = 0;
let skipped = 0;
for (const name of fs.readdirSync(source)) {
  if (SKIP.has(name)) continue;

  const skillDir = path.join(source, name);
  if (!fs.statSync(skillDir).isDirectory()) continue;
  if (!fs.existsSync(path.join(skillDir, 'SKILL.md'))) continue;

  const link = path.join(target, name);
  if (exists(link)) {
    let current = null;
    try {
      current = fs.readlinkSync(link);
    } catch {
      // A real directory is already at this path; leave it alone.
    }
    const pointsHere = current && path.resolve(path.dirname(link), current) === path.resolve(skillDir);
    if (pointsHere) {
      skipped += 1;
      continue;
    }
    if (current) {
      fs.unlinkSync(link);
    } else {
      skipped += 1;
      continue;
    }
  }

  fs.symlinkSync(skillDir, link, process.platform === 'win32' ? 'junction' : 'dir');
  linked += 1;
}

console.log(`[skills:link] ${linked} linked, ${skipped} already present -> .claude/skills`);
