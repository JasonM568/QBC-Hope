import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";

export async function GET() {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  const db = gate.admin;
  const now = Date.now();
  const taipeiDate = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const today = new Date(`${taipeiDate}T00:00:00+08:00`).getTime();
  const [total, advanced, newToday, active, logs] = await Promise.all([
    db.from("scanner_users").select("uid", { count: "exact", head: true }),
    db.from("scanner_users").select("uid", { count: "exact", head: true }).eq("tier", "進階"),
    db.from("scanner_users").select("uid", { count: "exact", head: true }).gte("created", today),
    db.from("scanner_users").select("uid", { count: "exact", head: true }).gte("last_seen", now - 7 * 86400000),
    db.from("scanner_logs").select("id", { count: "exact", head: true }),
  ]);
  for (const query of [total, advanced, newToday, active, logs]) if (query.error) return NextResponse.json({ error: query.error.message }, { status: 500 });
  // PostgREST has no GROUP BY endpoint. Fetch only grouping columns.
  const sources: Record<string, number> = {};
  const heard: Record<string, number> = {};
  for (let start = 0; ; start += 1000) {
    const { data, error } = await db.from("scanner_users").select("source,heard").range(start, start + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of data || []) {
      sources[row.source || "未標示"] = (sources[row.source || "未標示"] || 0) + 1;
      heard[row.heard || "未標示"] = (heard[row.heard || "未標示"] || 0) + 1;
    }
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json({ total: total.count, advanced: advanced.count, newToday: newToday.count, active: active.count, logs: logs.count,
    sources: Object.entries(sources).sort((a, b) => b[1] - a[1]).map(([source, count]) => ({ source, count })),
    heard: Object.entries(heard).sort((a, b) => b[1] - a[1]).map(([source, count]) => ({ source, count })) });
}
