import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const prepSrc = () => readFileSync(join(process.cwd(), 'src/components/owner/PrepTimer.tsx'), 'utf8');
const bannerSrc = () => readFileSync(join(process.cwd(), 'src/components/LiveOrderBanner.tsx'), 'utf8');
const chartSrc = () => readFileSync(join(process.cwd(), 'src/components/rider/WeeklyChart.tsx'), 'utf8');

describe('BUG-030: Client timer/UI correctness', () => {
  it('PrepTimer treats 00:00 as urgent (no falsy remaining && trap, explicit <=0)', () => {
    const s = prepSrc();
    // must handle diff <=0 explicitly
    expect(s).toMatch(/diff\s*<=\s*0/);
    // isUrgent should not be `remaining && parseInt` pattern
    expect(s).not.toMatch(/remaining\s*&&\s*parseInt/);
    // should explicitly treat 00:00 as urgent
    expect(s).toMatch(/00:00/);
    expect(s).toMatch(/isUrgent/);
    // ensure urgent check uses explicit handling (e.g., === '00:00' or <=0 or split)
    expect(s).toMatch(/isUrgent.*00:00|isUrgent.*<=/s);
  });

  it('LiveOrderBanner async callbacks no-op after unmount (cancelled flag)', () => {
    const s = bannerSrc();
    expect(s).toMatch(/cancelled/);
    expect(s).toMatch(/let\s+cancelled|const\s+cancelled|cancelled\s*=\s*true/);
    // should check cancelled before setActiveOrder
    expect(s).toMatch(/if\s*\(\s*cancelled/);
    // cleanup should set cancelled true
    expect(s).toMatch(/cancelled\s*=\s*true/);
  });

  it('WeeklyChart highlights today by IST date, not array position', () => {
    const s = chartSrc();
    // must NOT have `i === data.length - 1` as primary isToday
    expect(s).not.toMatch(/i\s*===\s*data\.length\s*-\s*1/);
    // must use IST timezone comparison
    expect(s).toMatch(/Asia\/Kolkata/);
    // must compare day.date to today IST date
    expect(s).toMatch(/toLocaleDateString/);
    expect(s).toMatch(/day\.date/);
  });
});
