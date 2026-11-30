import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";

const fixed = [
  { code: "DEV-OK-REG", tier: "註冊", days: null, devices: 2 },
  { code: "DEV-OK-PLUS", tier: "進階", days: null, devices: 2 },
  { code: "DEV-1DAY", tier: "註冊", days: 1, devices: 2 },
  { code: "DEV-1DEV", tier: "註冊", days: null, devices: 1 },
  { code: "DEV-EXP", tier: "註冊", days: null, devices: 2 },
  { code: "DEV-OFF", tier: "註冊", days: null, devices: 2 },
  { code: "DEV-FULL", tier: "註冊", days: null, devices: 2 },
];

export async function POST(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  let body: { action?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "格式錯誤" }, { status: 400 }); }
  const db = gate.admin;
  const now = Date.now();
  if (body.action === "seed") {
    const { data: existing, error: readError } = await db.from("scanner_codes").select("code").in("code", fixed.map((item) => item.code));
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
    const seen = new Set((existing || []).map((item) => item.code));
    const skipped = fixed.filter((item) => seen.has(item.code)).map((item) => item.code);
    const created: string[] = [];
    for (const item of fixed.filter((item) => !seen.has(item.code))) {
      const { error } = await db.from("scanner_codes").insert({
        code: item.code, kind: "團體", cap: item.code === "DEV-FULL" ? 1 : 999,
        used: 0, tier: item.tier, days: item.days, until: item.code === "DEV-EXP" ? now - 86400000 : null,
        devices: item.devices, source: "DEV-TEST", status: "啟用", owner: null, created: now, note: "開發功能測試", is_test: true,
      });
      if (error) {
        if (error.code === "23505") { skipped.push(item.code); continue; }
        return NextResponse.json({ error: error.message, created, skipped }, { status: 500 });
      }
      if (item.code === "DEV-OFF" || item.code === "DEV-FULL") {
        const { error: patchError } = await db.from("scanner_codes")
          .update(item.code === "DEV-OFF" ? { status: "停用" } : { used: 1 }).eq("code", item.code).eq("is_test", true);
        if (patchError) return NextResponse.json({ error: patchError.message, created, skipped }, { status: 500 });
      }
      created.push(item.code);
    }
    return NextResponse.json({ ok: true, created, skipped });
  }
  if (body.action === "developer") {
    const { count: activeCount, error: countError } = await db.from("scanner_codes")
      .select("*", { count: "exact", head: true }).eq("source", "DEV-MASTER").eq("is_test", true).eq("status", "啟用");
    if (countError) return NextResponse.json({ error: countError.message }, { status: 500 });
    if ((activeCount || 0) >= 10) return NextResponse.json({ error: "已達 10 組開發者測試碼上限，請先在下方停用一組再產生新的" }, { status: 400 });
    const code = "DEV-" + randomBytes(10).toString("hex").toUpperCase();
    const { error } = await db.from("scanner_codes").insert({
      code, kind: "團體", cap: 9999, used: 0, tier: "註冊", days: null, until: null,
      devices: 2, source: "DEV-MASTER", status: "啟用", owner: null, created: now,
      note: "開發者測試入口", is_test: true,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, code });
  }
  if (body.action === "clear") {
    const count = async (table: string, test: boolean) => {
      const { count: value, error } = await db.from(table).select("*", { count: "exact", head: true }).eq("is_test", test);
      if (error) throw error;
      return value || 0;
    };
    try {
      const userIds = async (isTest: boolean) => {
        const ids: string[] = [];
        for (let start = 0; ; start += 1000) {
          const { data, error } = await db.from("scanner_users").select("uid").eq("is_test", isTest).order("uid").range(start, start + 999);
          if (error) throw error;
          ids.push(...(data || []).map((item) => item.uid));
          if (!data || data.length < 1000) break;
        }
        return ids;
      };
      const relatedCount = async (table: "scanner_devices" | "scanner_logs", ids: string[]) => {
        let total = 0;
        for (let start = 0; start < ids.length; start += 200) {
          const { count: value, error } = await db.from(table).select("*", { count: "exact", head: true }).in("uid", ids.slice(start, start + 200));
          if (error) throw error;
          total += value || 0;
        }
        return total;
      };
      const formalIds = await userIds(false);
      const formalCounts = async () => ({ codes: await count("scanner_codes", false), users: await count("scanner_users", false),
        devices: await relatedCount("scanner_devices", formalIds), logs: await relatedCount("scanner_logs", formalIds) });
      const before = await formalCounts();
      const ids = await userIds(true);
      let logs = 0;
      let devices = 0;
      for (let start = 0; start < ids.length; start += 200) {
        const batch = ids.slice(start, start + 200);
        const [logResult, deviceResult] = await Promise.all([
          db.from("scanner_logs").delete().in("uid", batch).select("id"),
          db.from("scanner_devices").select("token", { count: "exact", head: true }).in("uid", batch),
        ]);
        if (logResult.error || deviceResult.error) throw logResult.error || deviceResult.error;
        logs += logResult.data?.length || 0;
        devices += deviceResult.count || 0;
      }
      const removed = { users: ids.length, codes: await count("scanner_codes", true), logs, devices };
      const { error: codeError } = await db.from("scanner_codes").delete().eq("is_test", true);
      if (codeError) throw codeError;
      const { error: userDeleteError } = await db.from("scanner_users").delete().eq("is_test", true);
      if (userDeleteError) throw userDeleteError;
      const after = await formalCounts();
      if (Object.keys(before).some((key) => before[key as keyof typeof before] !== after[key as keyof typeof after]))
        return NextResponse.json({ error: "正式資料數量變動，請立即檢查", before, after, removed }, { status: 500 });
      return NextResponse.json({ ok: true, removed, formalBefore: before, formalAfter: after });
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "清除失敗" }, { status: 500 }); }
  }
  return NextResponse.json({ error: "未知操作" }, { status: 400 });
}
