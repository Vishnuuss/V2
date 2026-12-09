import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

/**
 * Checks whether the required owner admin & payment tables exist in Supabase.
 * Does not expose any sensitive client/financial rows — only table readiness and migration SQL.
 */
export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const requiredTables = [
      "admin_users",
      "admin_sessions",
      "admin_login_attempts",
      "payments",
      "admin_audit_logs",
    ];

    const checks = await Promise.all(
      requiredTables.map(async (table) => {
        const { error } = await supabase.from(table).select("id").limit(1);
        return { table, ready: !error, error: error?.message || null };
      })
    );

    const missingTables = checks.filter((c) => !c.ready).map((c) => c.table);
    let migrationSql = "";

    if (missingTables.length > 0) {
      const sqlPath = path.resolve(
        process.cwd(),
        "supabase",
        "admin_and_sync_migration.sql"
      );
      if (fs.existsSync(sqlPath)) {
        migrationSql = fs.readFileSync(sqlPath, "utf8");
      }
    }

    const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const refMatch = projectUrl.match(/https:\/\/([a-z0-9-]+)\.supabase\.co/i);
    const supabaseSqlEditorUrl = refMatch
      ? `https://supabase.com/dashboard/project/${refMatch[1]}/sql/new`
      : "https://supabase.com/dashboard";

    return NextResponse.json({
      ready: missingTables.length === 0,
      missingTables,
      supabaseSqlEditorUrl,
      migrationSql,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ready: false,
        missingTables: ["unknown"],
        error: err instanceof Error ? err.message : "Setup check failed",
      },
      { status: 500 }
    );
  }
}
