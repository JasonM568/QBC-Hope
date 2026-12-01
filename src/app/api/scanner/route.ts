import { NextResponse } from "next/server";
import { HopeCore } from "@/lib/scanner/core";
import { createScannerStore } from "@/lib/scanner/supabase-store";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = await request.json(); }
  catch { return NextResponse.json({ ok: false, code: "BAD_JSON", message: "資料格式錯誤。" }); }
  if (!body || !["register", "login", "verify", "redeem", "log", "logout", "updateProfile"].includes(String(body.action)))
    return NextResponse.json({ ok: false, code: "ACTION", message: "未知的操作。" });
  try {
    const store = await createScannerStore();
    const result = await HopeCore.handle(store, body, Date.now(), Math.random) as { ok: boolean; [key: string]: unknown };
    if (result.ok) await store.flush();
    return NextResponse.json(result);
  } catch (error) {
    console.error("scanner API error", error);
    return NextResponse.json({ ok: false, code: "ERROR", message: "系統忙碌，請稍後再試。" }, { status: 500 });
  }
}
