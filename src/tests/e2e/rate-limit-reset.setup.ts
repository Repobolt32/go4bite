import { test } from '@playwright/test';
import { resetE2ERateLimits } from './e2eRateLimit';

test('reset shared rate-limit buckets', async () => {
  await resetE2ERateLimits();
});
