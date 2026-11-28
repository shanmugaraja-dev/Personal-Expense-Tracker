import { createClient, type Client, type Transaction } from '@libsql/client';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const DB_PATH = path.join(DATA_DIR, 'finance.db');

export const DEFAULT_CATEGORIES = [
  'Housing & Rent',
  'Food & Dining',
  'Groceries',
  'Bills & Utilities',
  'Daily Commute',
  'Trips & Vacations',
  'Health & Medical',
  'Shopping',
  'Entertainment & OTT',
  'Gifts & Donations',
  'Investments & Savings',
  'EMIs & Credit Cards',
  'Personal & Other',
];

export const DEFAULT_INCOME_CATEGORIES = [
  'Salary',
  'Freelance',
  'Business',
  'Investment',
  'Rental Income',
  'Bonus',
  'Refund',
  'Gift',
  'Other',
];

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface PreparedStmt {
  all<T = any>(...args: any[]): Promise<T[]>;
  get<T = any>(...args: any[]): Promise<T | undefined>;
  run(...args: any[]): Promise<{ lastInsertRowid: number; changes: number }>;
}

export interface AppDb {
  all<T = any>(sql: string, ...args: any[]): Promise<T[]>;
  get<T = any>(sql: string, ...args: any[]): Promise<T | undefined>;
  run(sql: string, ...args: any[]): Promise<{ lastInsertRowid: number; changes: number }>;
  exec(sql: string): Promise<void>;
  batch(statements: Array<string | { sql: string; args?: any[] }>): Promise<void>;
  transaction<T>(fn: (tx: AppDb) => Promise<T>): Promise<T>;
  prepare(sql: string): PreparedStmt;
}

function wrapClient(c: Client | Transaction): AppDb {
  const dbObj: AppDb = {
    async all<T = any>(sql: string, ...args: any[]): Promise<T[]> {
      const flatArgs = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      const r = await c.execute({ sql, args: flatArgs });
      return r.rows.map((row) => ({ ...row })) as T[];
    },

    async get<T = any>(sql: string, ...args: any[]): Promise<T | undefined> {
      const flatArgs = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      const r = await c.execute({ sql, args: flatArgs });
      return r.rows[0] ? ({ ...r.rows[0] } as T) : undefined;
    },

    async run(sql: string, ...args: any[]): Promise<{ lastInsertRowid: number; changes: number }> {
      const flatArgs = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      const r = await c.execute({ sql, args: flatArgs });
      return {
        lastInsertRowid: Number(r.lastInsertRowid || 0),
        changes: r.rowsAffected,
      };
    },

    async exec(sql: string): Promise<void> {
      await c.executeMultiple(sql);
    },

    async batch(statements: Array<string | { sql: string; args?: any[] }>): Promise<void> {
      const normalized = statements.map((s) => (typeof s === 'string' ? { sql: s } : s));
      await (c as any).batch(normalized, 'write');
    },

    async transaction<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
      if ('commit' in c) {
        // Already inside an active transaction, execute inside current context
        return await fn(dbObj);
      }
      const tx = await (c as Client).transaction('write');
      const wrappedTx = wrapClient(tx);
      try {
        const res = await fn(wrappedTx);
        await tx.commit();
        return res;
      } catch (err) {
        await tx.rollback();
        throw err;
      }
    },

    prepare(sql: string): PreparedStmt {
      return {
        all: async <T = any>(...args: any[]) => dbObj.all<T>(sql, ...args),
        get: async <T = any>(...args: any[]) => dbObj.get<T>(sql, ...args),
        run: async (...args: any[]) => dbObj.run(sql, ...args),
      };
    },
  };

  return dbObj;
}

let rawClient: Client | null = null;
let dbInstance: AppDb | null = null;

export function getDb(): AppDb {
  if (!dbInstance) {
    const tursoUrl = process.env.TURSO_DATABASE_URL;
    const tursoAuthToken = process.env.TURSO_AUTH_TOKEN;

    if (tursoUrl) {
      rawClient = createClient({
        url: tursoUrl,
        authToken: tursoAuthToken,
      });
    } else {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      rawClient = createClient({
        url: `file:${DB_PATH}`,
      });
    }

    dbInstance = wrapClient(rawClient);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (rawClient) {
    rawClient.close();
    rawClient = null;
    dbInstance = null;
  }
}

async function hasColumn(db: AppDb, table: string, column: string): Promise<boolean> {
  try {
    const cols = await db.all<{ name: string }>(`PRAGMA table_info(${table})`);
    return cols.some((c) => c.name === column);
  } catch {
    return false;
  }
}

export async function initializeSchema(db: AppDb): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      google_id TEXT,
      email TEXT,
      avatar_url TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON user_sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      bank_name TEXT NOT NULL,
      nickname TEXT DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      current_balance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      monthly_budget REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, name)
    );

    CREATE TABLE IF NOT EXISTS income_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(user_id, name)
    );

    CREATE TABLE IF NOT EXISTS income_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      tx_code TEXT NOT NULL,
      income_date TEXT NOT NULL,
      month TEXT NOT NULL,
      source TEXT NOT NULL,
      total_amount REAL NOT NULL,
      unallocated_amount REAL NOT NULL,
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS income_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      income_id INTEGER NOT NULL REFERENCES income_transactions(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      amount REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expense_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      tx_code TEXT NOT NULL,
      expense_date TEXT NOT NULL,
      month TEXT NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      subcategory TEXT DEFAULT '',
      amount REAL NOT NULL,
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
      description TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      tx_type TEXT NOT NULL,
      ref_table TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      tx_code TEXT,
      tx_date TEXT NOT NULL,
      month TEXT NOT NULL,
      bank_account_id INTEGER,
      category_id INTEGER,
      amount REAL NOT NULL,
      direction TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      from_bank_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
      to_bank_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      transfer_date TEXT NOT NULL,
      month TEXT NOT NULL,
      tx_code TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount REAL NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
      due_day INTEGER NOT NULL DEFAULT 1,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_paid_month TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_transfers_user ON account_transfers(user_id);
    CREATE INDEX IF NOT EXISTS idx_transfers_date ON account_transfers(transfer_date);
    CREATE INDEX IF NOT EXISTS idx_recurring_user ON recurring_bills(user_id);

    /* Performance Indexes for fast multi-screen queries */
    CREATE INDEX IF NOT EXISTS idx_expense_user_month ON expense_transactions(user_id, month);
    CREATE INDEX IF NOT EXISTS idx_expense_cat_user ON expense_transactions(category_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_expense_bank_user ON expense_transactions(bank_account_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_expense_date ON expense_transactions(expense_date DESC);

    CREATE INDEX IF NOT EXISTS idx_income_user_month ON income_transactions(user_id, month);
    CREATE INDEX IF NOT EXISTS idx_income_bank_user ON income_transactions(bank_account_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_income_date ON income_transactions(income_date DESC);

    CREATE INDEX IF NOT EXISTS idx_allocations_cat ON income_allocations(category_id);
    CREATE INDEX IF NOT EXISTS idx_allocations_income ON income_allocations(income_id);

    CREATE INDEX IF NOT EXISTS idx_ledger_user_month ON transaction_ledger(user_id, month, tx_date DESC);
    CREATE INDEX IF NOT EXISTS idx_banks_user ON bank_accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);
    CREATE INDEX IF NOT EXISTS idx_income_categories_user ON income_categories(user_id);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS app_settings (
      user_id INTEGER NOT NULL DEFAULT 0,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      tx_code TEXT,
      action TEXT NOT NULL,
      original_values TEXT NOT NULL,
      changed_values TEXT,
      timestamp TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_banks_user ON bank_accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);
    CREATE INDEX IF NOT EXISTS idx_income_user_month ON income_transactions(user_id, month);
    CREATE INDEX IF NOT EXISTS idx_income_date ON income_transactions(income_date);
    CREATE INDEX IF NOT EXISTS idx_expense_user_month ON expense_transactions(user_id, month);
    CREATE INDEX IF NOT EXISTS idx_expense_date ON expense_transactions(expense_date);
    CREATE INDEX IF NOT EXISTS idx_expense_category ON expense_transactions(category_id);
    CREATE INDEX IF NOT EXISTS idx_alloc_income ON income_allocations(income_id);
    CREATE INDEX IF NOT EXISTS idx_alloc_category ON income_allocations(category_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_user_date ON transaction_ledger(user_id, tx_date);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
  `);
}

export async function seedDefaultCategoriesForUser(db: AppDb, userId: number): Promise<void> {
  const now = new Date().toISOString();
  const seeded = await db.get<{ value: string }>(
    `SELECT value FROM app_settings WHERE user_id = ? AND key = 'default_categories_seeded'`,
    userId
  );

  if (!seeded) {
    for (const name of DEFAULT_CATEGORIES) {
      await db.run(
        `INSERT OR IGNORE INTO categories (user_id, name, is_default, notes, created_at) VALUES (?, ?, 1, '', ?)`,
        userId,
        name,
        now
      );
    }
    await db.run(
      `INSERT OR REPLACE INTO app_settings (user_id, key, value, updated_at) VALUES (?, 'default_categories_seeded', 'true', ?)`,
      userId,
      now
    );
  }
}

export async function seedDefaultIncomeCategoriesForUser(db: AppDb, userId: number): Promise<void> {
  const now = new Date().toISOString();
  const seeded = await db.get<{ value: string }>(
    `SELECT value FROM app_settings WHERE user_id = ? AND key = 'default_income_categories_seeded'`,
    userId
  );

  if (!seeded) {
    for (const name of DEFAULT_INCOME_CATEGORIES) {
      await db.run(
        `INSERT OR IGNORE INTO income_categories (user_id, name, is_default, notes, created_at) VALUES (?, ?, 1, '', ?)`,
        userId,
        name,
        now
      );
    }
    await db.run(
      `INSERT OR REPLACE INTO app_settings (user_id, key, value, updated_at) VALUES (?, 'default_income_categories_seeded', 'true', ?)`,
      userId,
      now
    );
  }
}

export async function claimLegacyRowsForFirstUser(db: AppDb, userId: number): Promise<void> {
  const legacyCount = (
    (await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM bank_accounts WHERE user_id IS NULL`)) || {
      cnt: 0,
    }
  ).cnt;
  const legacyCatCount = (
    (await db.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM categories WHERE user_id IS NULL`)) || {
      cnt: 0,
    }
  ).cnt;

  if (legacyCount > 0 || legacyCatCount > 0) {
    await db.run(`UPDATE bank_accounts SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE categories SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE income_transactions SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE expense_transactions SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE transaction_ledger SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE audit_logs SET user_id = ? WHERE user_id IS NULL`, userId);
    await db.run(`UPDATE OR IGNORE app_settings SET user_id = ? WHERE user_id = 0`, userId);
  }
}

export async function generateTxCode(
  db: AppDb,
  userId: number,
  prefix: 'INC' | 'EXP'
): Promise<string> {
  const table = prefix === 'INC' ? 'income_transactions' : 'expense_transactions';
  const row = (await db.get<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM ${table} WHERE user_id = ?`,
    userId
  )) || { cnt: 0 };
  let nextNum = row.cnt + 1;
  while (true) {
    const candidate = `${prefix}-${String(nextNum).padStart(4, '0')}`;
    const existing = await db.get(
      `SELECT 1 FROM ${table} WHERE user_id = ? AND tx_code = ?`,
      userId,
      candidate
    );
    if (!existing) {
      return candidate;
    }
    nextNum += 1;
  }
}

export interface CategorySummaryRow {
  id: number;
  name: string;
  is_default: number;
  notes: string;
  monthly_budget: number;
  created_at: string;
  allocated_amount: number;
  spent_amount: number;
  spent_in_period?: number;
  remaining_balance: number;
}

export async function getCategorySummaries(
  db: AppDb,
  userId: number,
  periodMonth?: string
): Promise<CategorySummaryRow[]> {
  const hasPeriod = typeof periodMonth === 'string' && /^\d{4}-\d{2}$/.test(periodMonth);

  const [categories, allocRows, spentRows, periodSpentRows] = await Promise.all([
    db.all<any>(
      `SELECT id, name, is_default, COALESCE(notes, '') AS notes, COALESCE(monthly_budget, 0) AS monthly_budget, created_at
       FROM categories WHERE user_id = ? ORDER BY is_default DESC, id ASC`,
      userId
    ),
    db.all<{ category_id: number; total: number }>(
      `SELECT ia.category_id, SUM(ia.amount) AS total
       FROM income_allocations ia
       JOIN categories c ON c.id = ia.category_id
       WHERE c.user_id = ?
       GROUP BY ia.category_id`,
      userId
    ),
    db.all<{ category_id: number; total: number }>(
      `SELECT category_id, SUM(amount) AS total
       FROM expense_transactions
       WHERE user_id = ?
       GROUP BY category_id`,
      userId
    ),
    hasPeriod
      ? db.all<{ category_id: number; total: number }>(
          `SELECT category_id, SUM(amount) AS total
           FROM expense_transactions
           WHERE user_id = ? AND month = ?
           GROUP BY category_id`,
          userId,
          periodMonth
        )
      : Promise.resolve([]),
  ]);

  const allocMap = new Map<number, number>(allocRows.map((r) => [r.category_id, r.total || 0]));
  const spentMap = new Map<number, number>(spentRows.map((r) => [r.category_id, r.total || 0]));
  const periodSpentMap = new Map<number, number>(
    periodSpentRows.map((r) => [r.category_id, r.total || 0])
  );

  return categories.map((c) => {
    const allocated = roundMoney(allocMap.get(c.id) || 0);
    const spent = roundMoney(spentMap.get(c.id) || 0);
    const spentPeriod = roundMoney(hasPeriod ? periodSpentMap.get(c.id) || 0 : spent);
    const budget = roundMoney(c.monthly_budget || 0);
    return {
      ...c,
      monthly_budget: budget,
      allocated_amount: allocated,
      spent_amount: spent,
      spent_in_period: spentPeriod,
      remaining_balance: roundMoney(allocated - spent),
    };
  });
}

export async function getCategoryBalance(
  db: AppDb,
  userId: number,
  categoryId: number
): Promise<{
  id: number;
  name: string;
  allocated: number;
  spent: number;
  remaining: number;
} | null> {
  const row = await db.get<{ id: number; name: string; allocated: number; spent: number }>(
    `
    SELECT
      c.id,
      c.name,
      COALESCE((SELECT SUM(ia.amount) FROM income_allocations ia WHERE ia.category_id = c.id), 0) AS allocated,
      COALESCE((SELECT SUM(et.amount) FROM expense_transactions et WHERE et.category_id = c.id AND et.user_id = ?), 0) AS spent
    FROM categories c
    WHERE c.id = ? AND c.user_id = ?
  `,
    userId,
    categoryId,
    userId
  );

  if (!row) return null;
  const allocated = roundMoney(row.allocated);
  const spent = roundMoney(row.spent);
  return {
    id: row.id,
    name: row.name,
    allocated,
    spent,
    remaining: roundMoney(allocated - spent),
  };
}
