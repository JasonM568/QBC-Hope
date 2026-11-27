import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";

export async function GET() {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  const [codes, users] = await Promise.all([
    gate.admin.from("scanner_codes").select("code,kind,cap,used,tier,source,status,created").order("created", { ascending: false }).limit(200),
    gate.admin.from("scanner_users").select("uid,name,phone,tier,source,status,created").order("created", { ascending: false }).limit(200),
  ]);
  if (codes.error || users.error) return NextResponse.json({ error: codes.error?.message || users.error?.message }, { status: 500 });
  return NextResponse.json({ codes: codes.data, users: users.data });
}

export async function POST(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  let body: { table?: string; ids?: string[]; status?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "格式錯誤" }, { status: 400 }); }
  if (!body || !["codes", "users"].includes(String(body.table)) || !["啟用", "停用"].includes(String(body.status)) ||
      !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 200 || !body.ids.every((id) => typeof id === "string" && id.length > 0))
    return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  const table = body.table === "codes" ? "scanner_codes" : "scanner_users";
  const key = body.table === "codes" ? "code" : "uid";
  const { error } = await gate.admin.from(table).update({ status: body.status }).in(key, body.ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, updated: body.ids.length });
}
