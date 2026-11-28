import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";

export async function GET(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  const db = gate.admin;
  const includeTest = new URL(request.url).searchParams.get("includeTest") === "1";
  const now = Date.now();
  const taipeiDate = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const today = new Date(`${taipeiDate}T00:00:00+08:00`).getTime();
  const userCount = (field?: "tier" | "created" | "last_seen", value?: string | number) => {
    let query = db.from("scanner_users").select("uid", { count: "exact", head: true });
    if (!includeTest) query = query.eq("is_test", false);
    if (field === "tier") query = query.eq("tier", String(value));
    if (field === "created" || field === "last_seen") query = query.gte(field, Number(value));
    return query;
  };
  const [total, advanced, newToday, active] = await Promise.all([
    userCount(), userCount("tier", "進階"), userCount("created", today), userCount("last_seen", now - 7 * 86400000),
  ]);
  for (const query of [total, advanced, newToday, active]) if (query.error) return NextResponse.json({ error: query.error.message }, { status: 500 });
  // PostgREST has no GROUP BY endpoint. Fetch only grouping columns.
  const sources: Record<string, number> = {};
  const heard: Record<string, number> = {};
  const formalIds = new Set<string>();
  for (let start = 0; ; start += 1000) {
    let query = db.from("scanner_users").select("uid,source,heard,is_test").order("uid").range(start, start + 999);
    if (!includeTest) query = query.eq("is_test", false);
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of data || []) {
      formalIds.add(row.uid);
      sources[row.source || "未標示"] = (sources[row.source || "未標示"] || 0) + 1;
      heard[row.heard || "未標示"] = (heard[row.heard || "未標示"] || 0) + 1;
    }
    if (!data || data.length < 1000) break;
  }
  let logCount = 0;
  if (includeTest) {
    const { count, error } = await db.from("scanner_logs").select("id", { count: "exact", head: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    logCount = count || 0;
  } else {
    for (let start = 0; ; start += 1000) {
      const { data, error } = await db.from("scanner_logs").select("uid").order("id").range(start, start + 999);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      logCount += (data || []).filter((row) => formalIds.has(row.uid)).length;
      if (!data || data.length < 1000) break;
    }
  }
  return NextResponse.json({ total: total.count, advanced: advanced.count, newToday: newToday.count, active: active.count, logs: logCount,
    sources: Object.entries(sources).sort((a, b) => b[1] - a[1]).map(([source, count]) => ({ source, count })),
    heard: Object.entries(heard).sort((a, b) => b[1] - a[1]).map(([source, count]) => ({ source, count })) });
}
