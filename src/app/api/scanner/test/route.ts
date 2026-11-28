import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createScannerStore } from "@/lib/scanner/supabase-store";
import { HopeCore } from "@/lib/scanner/core";

export async function POST(request: Request) {
  let body: { action?: string; token?: string; state?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ ok: false, message: "格式錯誤" }, { status: 400 }); }
  if (!body || typeof body.token !== "string" || !["inspect", "state", "reset"].includes(String(body.action)))
    return NextResponse.json({ ok: false, message: "參數錯誤" }, { status: 400 });
  const db = createServiceRoleClient();
  const { data: device, error: deviceError } = await db.from("scanner_devices").select("uid").eq("token", body.token).maybeSingle();
  if (deviceError || !device) return NextResponse.json({ ok: false, code: "BAD_TOKEN", message: "裝置憑證無效" }, { status: 401 });
  const { data: user, error: userError } = await db.from("scanner_users").select("uid,is_test,source,code").eq("uid", device.uid).maybeSingle();
  if (userError || !user || user.is_test !== true || user.source !== "DEV-MASTER")
    return NextResponse.json({ ok: false, code: "FORBIDDEN", message: "沒有測試工具權限" }, { status: 403 });
  const { data: developerCodes, error: codeError } = await db.from("scanner_codes").select("code").eq("source", "DEV-MASTER").eq("is_test", true).eq("status", "啟用");
  if (codeError || !(developerCodes || []).some((item) => item.code.replace(/-/g, "") === user.code.replace(/-/g, "")))
    return NextResponse.json({ ok: false, code: "FORBIDDEN", message: "開發者測試碼已停用或換發" }, { status: 403 });

  if (body.action === "reset") {
    const uid = user.uid;
    const results = await Promise.all([
      db.from("scanner_logs").delete().eq("uid", uid),
      db.from("scanner_codes").delete().eq("owner", uid).eq("kind", "推薦").eq("is_test", true),
    ]);
    for (const result of results) if (result.error) return NextResponse.json({ ok: false, message: result.error.message }, { status: 500 });
    const { error: restoreError } = await db.from("scanner_users").update({ tier: "註冊", exp: 0, plus_exp: null, ref_count: 0, status: "啟用", last_seen: Date.now() }).eq("uid", uid).eq("is_test", true);
    if (restoreError) return NextResponse.json({ ok: false, message: restoreError.message }, { status: 500 });
    const { error: deleteError } = await db.from("scanner_devices").delete().eq("uid", uid);
    if (deleteError) return NextResponse.json({ ok: false, message: deleteError.message }, { status: 500 });
    return NextResponse.json({ ok: true, message: "測試資料已重置，請重新登入。" });
  }

  const store = await createScannerStore();
  const found = store.find("users", (item) => item.uid === user.uid);
  if (!found) return NextResponse.json({ ok: false, message: "找不到使用者" }, { status: 404 });
  if (body.action === "state") {
    const now = Date.now();
    const patches: Record<string, Record<string, unknown>> = {
      registered: { tier: "註冊", exp: 0, plusExp: null, status: "啟用" },
      advanced: { tier: "進階", exp: 0, plusExp: null, status: "啟用" },
      expired: { tier: "註冊", exp: now - 1, plusExp: null, status: "啟用" },
      disabled: { status: "停用" },
    };
    if (!body.state || !patches[body.state]) return NextResponse.json({ ok: false, message: "狀態錯誤" }, { status: 400 });
    const dbPatch = Object.fromEntries(Object.entries({
      tier: patches[body.state].tier, exp: patches[body.state].exp,
      plus_exp: patches[body.state].plusExp, status: patches[body.state].status,
    }).filter(([, value]) => value !== undefined));
    const { error } = await db.from("scanner_users").update(dbPatch).eq("uid", user.uid).eq("is_test", true).select("uid").single();
    if (error) return NextResponse.json({ ok: false, message: error.message }, { status: 500 });
    Object.assign(found.obj, patches[body.state]);
  }
  return NextResponse.json({ ok: true, me: HopeCore.out(store, found.obj, Date.now()) });
}
