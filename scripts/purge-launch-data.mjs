#!/usr/bin/env node
/**
 * Clears application data from the backend SQLite database for a controlled
 * pre-launch reset. This does not delete Firebase Authentication users.
 *
 * Dry run (safe):
 *   npm run data:purge-launch
 *
 * Apply after reviewing the counts:
 *   npm run data:purge-launch -- --apply --confirm-purge-all
 */
import path from "node:path";

import sqlite3 from "sqlite3";
import { open } from "sqlite";

const DATABASE_TABLES = [
  "messages",
  "conversations",
  "usage_daily",
  "usage_periods",
  "usage_actions",
  "serper_usage_daily",
  "recipe_history",
  "apple_notification_events",
  "apple_transactions",
  "apple_subscriptions",
  "apple_sign_in_credentials",
  "account_deletions",
  "apple_subscription_ownership",
  "users",
  "trial_devices",
];

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const confirmed = args.has("--confirm-purge-all");
const force = args.has("--force");
const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
const databasePath = String(process.env.SQLITE_PATH || "").trim();

if (nodeEnv !== "production" && !force) {
  console.error(
    `Refusing to run with NODE_ENV=${nodeEnv || "(unset)"}. ` +
      "Run this against the production Railway shell, or pass --force for a local copy."
  );
  process.exit(1);
}
if (!databasePath) {
  console.error("SQLITE_PATH is required.");
  process.exit(1);
}
if (apply && !confirmed) {
  console.error(
    "Refusing to delete data without --apply --confirm-purge-all. " +
      "Run without --apply first to review the counts."
  );
  process.exit(1);
}

const db = await open({ filename: databasePath, driver: sqlite3.Database });

try {
  console.log(`database: ${path.resolve(databasePath)}`);
  console.log(`NODE_ENV: ${nodeEnv || "(unset)"}`);

  const tableRows = await db.all(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  const tableNames = new Set(tableRows.map((row) => row.name));
  const missing = DATABASE_TABLES.filter((name) => !tableNames.has(name));
  if (missing.length) {
    console.warn(
      `warning: schema tables not present and therefore already empty: ${missing.join(
        ", "
      )}`
    );
  }
  const existingTables = DATABASE_TABLES.filter((name) =>
    tableNames.has(name)
  );

  let totalRows = 0;
  for (const table of existingTables) {
    const row = await db.get(`SELECT COUNT(*) AS count FROM ${table}`);
    const count = Number(row?.count || 0);
    totalRows += count;
    console.log(`${table.padEnd(32)} ${count}`);
  }
  console.log(`${"TOTAL".padEnd(32)} ${totalRows}`);

  if (!apply) {
    console.log("\ndry run: no changes written.");
    console.log(
      "To erase the reviewed rows, rerun with --apply --confirm-purge-all."
    );
    console.log(
      "Firebase Authentication users are separate and must be removed in Firebase if desired."
    );
  } else {
    const backupPath = `${databasePath}.backup-before-purge-${Date.now()}`;
    await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    await db.exec(`VACUUM INTO ${JSON.stringify(backupPath)}`);
    console.log(`backup: ${backupPath}`);

    await db.exec("BEGIN IMMEDIATE");
    try {
      for (const table of existingTables) {
        await db.run(`DELETE FROM ${table}`);
      }
      if (tableNames.has("sqlite_sequence")) {
        await db.exec(`
          DELETE FROM sqlite_sequence
          WHERE name IN (
            'messages',
            'conversations',
            'usage_daily',
            'serper_usage_daily',
            'recipe_history',
            'trial_devices'
          )
        `);
      }
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK").catch(() => {});
      throw error;
    }

    await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    console.log("application rows purged");
    console.log(
      "Firebase Authentication users were not changed; remove test identities in Firebase if desired."
    );
  }
} finally {
  await db.close();
}
