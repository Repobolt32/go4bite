import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs, { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');
const FRIENDLY_ID_MIGRATION = '20261206000001_order_friendly_id.sql';

type Client = import('pg').Client;

interface PgHarness {
  port: number;
  client: Client;
  stop: () => Promise<void>;
}

async function startPostgres(prefix: string, portBase: number): Promise<PgHarness> {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const { Client: PgClient } = await import('pg');
  const dataDir = fs.mkdtempSync(join(os.tmpdir(), prefix));
  const port = portBase + Math.floor(Math.random() * 300);
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user: 'postgres',
    password: 'postgres',
    persistent: false,
    initdbFlags: ['--encoding=UTF8'],
  });
  await pg.initialise();
  await pg.start();
  process.env.PGCLIENTENCODING = 'utf8';
  const client = new PgClient({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password: 'postgres',
    database: 'postgres',
  });
  await client.connect();
  return {
    port,
    client,
    stop: async () => {
      await client.end().catch(() => {});
      await pg.stop().catch(() => {});
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

async function createRestaurant(client: Client): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    "INSERT INTO public.restaurants (name) VALUES ('Test Restaurant') RETURNING id"
  );
  return rows[0].id;
}

async function createRestaurantWithPrefix(
  client: Client,
  prefix: string
): Promise<string> {
  const restaurantId = await createRestaurant(client);
  await setPrefix(client, restaurantId, prefix);
  return restaurantId;
}

async function setPrefix(
  client: Client,
  restaurantId: string,
  prefix: string
): Promise<void> {
  await client.query(
    `INSERT INTO public.restaurant_profile (restaurant_id, order_prefix)
     VALUES ($1, $2)
     ON CONFLICT (restaurant_id) DO UPDATE SET order_prefix = EXCLUDED.order_prefix`,
    [restaurantId, prefix]
  );
}

async function insertOrder(
  client: Client,
  args: { restaurantId?: string | null; createdAt: string; friendlyId?: string | null }
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO public.orders
       (id, friendly_id, customer_name, customer_phone, delivery_address, items,
        total_amount, payment_method, payment_status, order_status, created_at, restaurant_id)
     VALUES ($1, $2, 'Test Customer', '9000000000', 'Test Address', '[]'::jsonb,
             100, 'cod', 'pending', 'created', $3, $4)`,
    [id, args.friendlyId ?? null, args.createdAt, args.restaurantId ?? null]
  );
  return id;
}

async function fetchOrder(
  client: Client,
  id: string
): Promise<{ friendly_id: string; order_day: string }> {
  const { rows } = await client.query<{ friendly_id: string; order_day: string }>(
    `SELECT friendly_id, to_char(order_day, 'YYYY-MM-DD') AS order_day
       FROM public.orders
      WHERE id = $1`,
    [id]
  );
  return rows[0];
}

describe('Order friendly ID — daily IST serial assigned at insert', () => {
  let db: PgHarness;

  beforeAll(async () => {
    db = await startPostgres('friendly-id-full-', 56600);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { replay } = require('../../../../scripts/replay-migrations.js') as {
      replay: (args: {
        dir: string;
        client: { query: (sql: string) => Promise<unknown> };
      }) => Promise<{ applied: number; total: number }>;
    };
    const { applied, total } = await replay({ dir: MIGRATIONS_DIR, client: db.client });
    expect(applied).toBe(total);
  }, 300000);

  afterAll(async () => {
    await db?.stop();
  });

  it('assigns PREFIX-0001, PREFIX-0002 and resets on the next IST day', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'TST');

    // 2031-01-05T04:00:00Z = 2031-01-05 09:30 IST
    const first = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-01-05T04:00:00Z',
    });
    const second = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-01-05T05:00:00Z',
    });
    // 2031-01-05T18:30:00Z = 2031-01-06 00:00 IST — a new order day.
    const nextDay = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-01-05T18:30:00Z',
    });

    expect(await fetchOrder(db.client, first)).toEqual({
      friendly_id: 'TST-0001',
      order_day: '2031-01-05',
    });
    expect((await fetchOrder(db.client, second)).friendly_id).toBe('TST-0002');
    expect(await fetchOrder(db.client, nextDay)).toEqual({
      friendly_id: 'TST-0001',
      order_day: '2031-01-06',
    });
  });

  it('resets exactly at IST midnight (23:59:59 vs 00:00:00)', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'MID');
    const beforeMidnight = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-02-05T18:29:59Z', // 2031-02-05 23:59:59 IST
    });
    const atMidnight = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-02-05T18:30:00Z', // 2031-02-06 00:00:00 IST
    });

    expect(await fetchOrder(db.client, beforeMidnight)).toEqual({
      friendly_id: 'MID-0001',
      order_day: '2031-02-05',
    });
    expect(await fetchOrder(db.client, atMidnight)).toEqual({
      friendly_id: 'MID-0001',
      order_day: '2031-02-06',
    });
  });

  it('widens past four digits instead of truncating the serial', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'WIDE');
    await db.client.query(
      `INSERT INTO public.order_daily_counters (order_day, last_serial)
       VALUES ('2031-03-05', 9999)`
    );

    const id = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-03-05T04:00:00Z',
    });
    expect((await fetchOrder(db.client, id)).friendly_id).toBe('WIDE-10000');
  });

  it('assigns a unique serial to concurrent inserts', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'CONC');
    const { Client: PgClient } = await import('pg');
    const clients = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const c = new PgClient({
          host: '127.0.0.1',
          port: db.port,
          user: 'postgres',
          password: 'postgres',
          database: 'postgres',
        });
        await c.connect();
        return c;
      })
    );

    try {
      const ids = await Promise.all(
        clients.map((c) =>
          insertOrder(c, { restaurantId, createdAt: '2031-04-05T04:00:00Z' })
        )
      );
      const serials: string[] = [];
      for (const id of ids) {
        serials.push((await fetchOrder(db.client, id)).friendly_id);
      }
      expect(serials.sort()).toEqual([
        'CONC-0001',
        'CONC-0002',
        'CONC-0003',
        'CONC-0004',
        'CONC-0005',
      ]);
    } finally {
      await Promise.all(clients.map((c) => c.end().catch(() => {})));
    }
  });

  it('falls back to the ORD prefix when the order has no profile', async () => {
    const id = await insertOrder(db.client, {
      createdAt: '2031-05-05T04:00:00Z',
      restaurantId: null,
    });
    expect((await fetchOrder(db.client, id)).friendly_id).toBe('ORD-0001');
  });

  it('reads the prefix from restaurant_profile when the clone config changes it', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'AAA');
    await insertOrder(db.client, { restaurantId, createdAt: '2031-06-05T04:00:00Z' });

    await db.client.query(
      'UPDATE public.restaurant_profile SET order_prefix = $1 WHERE restaurant_id = $2',
      ['BBB', restaurantId]
    );
    const id = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-06-05T05:00:00Z',
    });
    expect((await fetchOrder(db.client, id)).friendly_id).toBe('BBB-0002');
  });

  it('rejects a duplicate (order day, friendly number) pair', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'UNIQ');
    await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-07-05T04:00:00Z',
      friendlyId: 'UNIQ-0042',
    });

    await expect(
      insertOrder(db.client, {
        restaurantId,
        createdAt: '2031-07-05T05:00:00Z',
        friendlyId: 'UNIQ-0042',
      })
    ).rejects.toThrow(/duplicate key/i);

    // The same friendly number is allowed on a different IST day.
    await expect(
      insertOrder(db.client, {
        restaurantId,
        createdAt: '2031-07-06T04:00:00Z',
        friendlyId: 'UNIQ-0042',
      })
    ).resolves.toBeTruthy();
  });

  it('leaves an explicitly supplied friendly ID untouched', async () => {
    const id = await insertOrder(db.client, {
      createdAt: '2031-08-05T04:00:00Z',
      friendlyId: 'FIXTURE-ABC',
    });
    expect(await fetchOrder(db.client, id)).toEqual({
      friendly_id: 'FIXTURE-ABC',
      order_day: '2031-08-05',
    });
  });

  it('assigns the friendly ID on the production create_order_with_items path', async () => {
    const restaurantId = await createRestaurantWithPrefix(db.client, 'RPC');
    const { rows } = await db.client.query<{ order_id: string }>(
      `SELECT public.create_order_with_items($1::jsonb, $2::jsonb) AS order_id`,
      [
        JSON.stringify({
          customer_name: 'RPC Customer',
          customer_phone: '9000000001',
          delivery_address: 'RPC Address',
          items: [{ price: 50, quantity: 2 }],
          payment_method: 'cod',
          payment_status: 'pending',
          order_status: 'confirmed',
          restaurant_id: restaurantId,
        }),
        JSON.stringify([{ price_at_order: 50, quantity: 2 }]),
      ]
    );

    const saved = await fetchOrder(db.client, rows[0].order_id);
    expect(saved.friendly_id).toBe('RPC-0001');
    expect(saved.order_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('Order friendly ID — backfill of existing orders', () => {
  let db: PgHarness;

  beforeAll(async () => {
    db = await startPostgres('friendly-id-backfill-', 57000);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const replayModule = require('../../../../scripts/replay-migrations.js') as {
      PREAMBLE: string;
      rewriteForReplay: (sql: string) => string;
    };
    await db.client.query(replayModule.PREAMBLE);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      if (file >= FRIENDLY_ID_MIGRATION) continue;
      await db.client.query(
        replayModule.rewriteForReplay(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
      );
    }
  }, 300000);

  afterAll(async () => {
    await db?.stop();
  });

  it('backfills in creation order per IST day after the highest existing serial', async () => {
    // The profile predates order_prefix, so the backfill uses the ORD default.
    const restaurantId = await createRestaurant(db.client);

    // Inserted out of chronological order on purpose.
    const ten = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-10T05:00:00Z', // 10:30 IST
    });
    const eight = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-10T03:00:00Z', // 08:30 IST
    });
    const existing = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-10T02:00:00Z', // 07:30 IST
      friendlyId: 'OLD-9',
    });
    const nine = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-10T04:00:00Z', // 09:30 IST
    });
    const nextDay = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-11T04:00:00Z',
    });
    const orphan = await insertOrder(db.client, {
      createdAt: '2031-09-12T04:00:00Z',
      restaurantId: null,
    });

    await db.client.query(readFileSync(join(MIGRATIONS_DIR, FRIENDLY_ID_MIGRATION), 'utf8'));

    expect(await fetchOrder(db.client, existing)).toEqual({
      friendly_id: 'OLD-9',
      order_day: '2031-09-10',
    });
    expect(await fetchOrder(db.client, eight)).toEqual({
      friendly_id: 'ORD-0010',
      order_day: '2031-09-10',
    });
    expect(await fetchOrder(db.client, nine)).toEqual({
      friendly_id: 'ORD-0011',
      order_day: '2031-09-10',
    });
    expect(await fetchOrder(db.client, ten)).toEqual({
      friendly_id: 'ORD-0012',
      order_day: '2031-09-10',
    });
    expect(await fetchOrder(db.client, nextDay)).toEqual({
      friendly_id: 'ORD-0001',
      order_day: '2031-09-11',
    });
    expect(await fetchOrder(db.client, orphan)).toEqual({
      friendly_id: 'ORD-0001',
      order_day: '2031-09-12',
    });

    // After the clone configures its prefix, new orders use it; the seeded
    // counter keeps the day's serial sequence going.
    await setPrefix(db.client, restaurantId, 'BF');
    const afterBackfill = await insertOrder(db.client, {
      restaurantId,
      createdAt: '2031-09-10T06:00:00Z',
    });
    expect((await fetchOrder(db.client, afterBackfill)).friendly_id).toBe('BF-0013');
  });
});
