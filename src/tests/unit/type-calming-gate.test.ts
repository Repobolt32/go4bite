import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SCOPE_FILES = [
  'src/components/owner/OwnerDashboardClient.tsx',
  'src/components/owner/OrderCard.tsx',
  'src/components/owner/PrepTimer.tsx',
  'src/components/owner/RiderPanel.tsx',
  'src/components/owner/RiderPayoutsPanel.tsx',
  'src/components/owner/SettlementHistory.tsx',
  'src/components/owner/PlanUsagePanel.tsx',
  'src/components/owner/PlanUsageBanner.tsx',
  'src/components/owner/RapidoDispatch.tsx',
  'src/components/owner/BellNotification.tsx',
  'src/components/owner/OnlineToggle.tsx',
  'src/components/admin/ReportsClient.tsx',
  'src/app/admin/layout.tsx',
];

const FORBIDDEN = ['font-black', 'tracking-widest', 'tracking-wider', 'tracking-[0.2em]'];

describe('type calming gate — owner POS uses calm weights', () => {
  for (const file of SCOPE_FILES) {
    it(`${file} has no font-black or ultra-wide tracking`, () => {
      const content = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      for (const token of FORBIDDEN) {
        expect(
          content.includes(token),
          `${file} still contains "${token}" — replace: font-black→font-semibold, tracking-widest/wider→tracking-wide, tracking-[0.2em]→tracking-[0.08em]`
        ).toBe(false);
      }
    });
  }
});
