import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";
import { createScannerStore } from "@/lib/scanner/supabase-store";
import { HopeCore } from "@/lib/scanner/core";

export async function POST(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  try {
    const input = await request.json();
    if (!input || typeof input !== "object") return NextResponse.json({ error: "格式錯誤" }, { status: 400 });
    const form = { ...input };
    form.isTest = input.isTest === true;
    if (form.isTest) form.source = "DEV-TEST";
    if (form.until) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(form.until))) return NextResponse.json({ error: "到期日格式錯誤" }, { status: 400 });
      form.until = new Date(`${form.until}T23:59:59+08:00`).getTime();
      if (!Number.isFinite(form.until)) return NextResponse.json({ error: "到期日格式錯誤" }, { status: 400 });
    }
    const store = await createScannerStore();
    const codes = HopeCore.createCodes(store, form, Date.now(), Math.random);
    await store.flush();
    return NextResponse.json({ ok: true, codes });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "產碼失敗" }, { status: 400 });
  }
}
