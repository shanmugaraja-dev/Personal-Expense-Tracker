import Database from 'better-sqlite3';
import { createClient } from '@libsql/client';
import dotenv from 'dotenv';
dotenv.config();

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!url || !authToken) {
  console.error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN in .env');
  process.exit(1);
}

const localDb = new Database('./data/finance.db');
const turso = createClient({ url, authToken });

async function sync() {
  console.log('Connecting to Turso at', url);

  // 1. Get all tables from local SQLite
  const tables = localDb
    .prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all();

  console.log(`Found ${tables.length} tables locally:`, tables.map(t => t.name).join(', '));

  // 2. Create tables on Turso
  for (const table of tables) {
    console.log(`Creating table ${table.name}...`);
    try {
      await turso.execute(table.sql);
    } catch (err) {
      if (!err.message?.includes('already exists')) {
        console.warn(`Warning on table ${table.name}:`, err.message);
      }
    }
  }

  // 3. Create indices on Turso
  const indices = localDb
    .prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL")
    .all();

  for (const idx of indices) {
    try {
      await turso.execute(idx.sql);
    } catch (err) {
      if (!err.message?.includes('already exists')) {
        console.warn(`Warning on index ${idx.name}:`, err.message);
      }
    }
  }

  // 4. Sync data for each table
  for (const table of tables) {
    const rows = localDb.prepare(`SELECT * FROM "${table.name}"`).all();
    console.log(`Syncing ${rows.length} rows for ${table.name}...`);
    if (rows.length === 0) continue;

    for (const row of rows) {
      const keys = Object.keys(row);
      const cols = keys.map(k => `"${k}"`).join(', ');
      const placeholders = keys.map(() => '?').join(', ');
      const values = keys.map(k => row[k]);

      const sql = `INSERT OR REPLACE INTO "${table.name}" (${cols}) VALUES (${placeholders})`;
      try {
        await turso.execute({ sql, args: values });
      } catch (err) {
        console.error(`Error inserting row into ${table.name}:`, err.message);
      }
    }
  }

  console.log('Sync to Turso completed successfully!');
}

sync().catch(err => {
  console.error('Sync failed:', err);
  process.exit(1);
});
