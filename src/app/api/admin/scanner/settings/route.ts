import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";

export async function GET() {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  const { data, error } = await gate.admin.from("scanner_settings").select("key,label,value,updated_at").order("key");
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ settings: data });
}

export async function PUT(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  let body: { key?: string; value?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "格式錯誤" }, { status: 400 }); }
  if (!body || typeof body.key !== "string" || typeof body.value !== "string") return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  const { data: existing, error: readError } = await gate.admin.from("scanner_settings").select("key").eq("key", body.key).single();
  if (readError || !existing) return NextResponse.json({ error: "找不到設定值" }, { status: 404 });
  if (["refCount", "refNeed", "refDays", "rewardDays"].includes(body.key) && (!/^\d+$/.test(body.value) || Number(body.value) > 500 || (["refCount", "refNeed"].includes(body.key) && Number(body.value) < 1)))
    return NextResponse.json({ error: "請填有效的非負整數（最多 500）" }, { status: 400 });
  if (["rewardTier", "refTier"].includes(body.key) && !["註冊", "進階"].includes(body.value)) return NextResponse.json({ error: "層級只能填註冊或進階" }, { status: 400 });
  if (body.key === "consentVersion" && (!body.value.trim() || body.value.length > 80)) return NextResponse.json({ error: "告知版本不可空白" }, { status: 400 });
  const { error } = await gate.admin.from("scanner_settings").update({ value: body.value, updated_at: new Date().toISOString() }).eq("key", body.key);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}
