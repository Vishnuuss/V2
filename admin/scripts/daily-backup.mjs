#!/usr/bin/env node
/**
 * Daily automated JSON backup of all AISORIGIN Supabase tables.
 * Usage: node scripts/daily-backup.mjs
 * Schedule on Windows Task Scheduler or cron daily at 02:00 IST.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const TABLES = [
  "clients",
  "agents",
  "campaigns",
  "campaign_leads",
  "call_logs",
  "wallet_transactions",
  "payments",
  "dnd_opt_outs",
  "admin_audit_logs",
];

async function main() {
  const snapshot = {
    exportedAt: new Date().toISOString(),
    tables: {},
  };

  for (const table of TABLES) {
    const { data, error } = await supabase.from(table).select("*");
    if (error) {
      snapshot.tables[table] = { error: error.message, rows: [] };
    } else {
      snapshot.tables[table] = { count: (data || []).length, rows: data || [] };
    }
  }

  const outDir = path.resolve(process.cwd(), "backups");
  fs.mkdirSync(outDir, { recursive: true });
  const dateTag = new Date().toISOString().slice(0, 10);
  const outFile = path.join(outDir, `aisorigin-backup-${dateTag}.json`);
  fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2), "utf8");
  console.log(`Backup written successfully -> ${outFile}`);
}

main().catch((err) => {
  console.error("Backup failed:", err);
  process.exit(1);
});
