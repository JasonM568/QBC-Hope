import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/admin-api";
import { createHmac } from "node:crypto";

const opaqueId = (code: string) => "dev:" + createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(code).digest("hex");

export async function GET(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;
  const filter = new URL(request.url).searchParams.get("filter") || "formal";
  if (!["formal", "test", "all"].includes(filter)) return NextResponse.json({ error: "篩選錯誤" }, { status: 400 });
  let codeQuery = gate.admin.from("scanner_codes").select("code,kind,cap,used,tier,source,status,created,is_test").order("created", { ascending: false }).limit(200);
  let userQuery = gate.admin.from("scanner_users").select("uid,name,phone,tier,source,status,created,is_test").order("created", { ascending: false }).limit(200);
  if (filter !== "all") { codeQuery = codeQuery.eq("is_test", filter === "test"); userQuery = userQuery.eq("is_test", filter === "test"); }
  const [codes, users] = await Promise.all([
    codeQuery,
    userQuery,
  ]);
  if (codes.error || users.error) return NextResponse.json({ error: codes.error?.message || users.error?.message }, { status: 500 });
  return NextResponse.json({
    codes: (codes.data || []).map((item) => item.source === "DEV-MASTER"
      ? { ...item, id: opaqueId(item.code), code: "DEV-••••••••••••••••••••" }
      : { ...item, id: item.code }),
    users: users.data,
  });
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
  let ids = body.ids;
  if (body.table === "codes" && ids.some((id) => id.startsWith("dev:"))) {
    const { data: devCodes, error: readError } = await gate.admin.from("scanner_codes").select("code").eq("source", "DEV-MASTER").eq("is_test", true);
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
    const map = new Map((devCodes || []).map((item) => [opaqueId(item.code), item.code]));
    if (ids.some((id) => id.startsWith("dev:") && !map.has(id))) return NextResponse.json({ error: "測試碼識別失效" }, { status: 400 });
    ids = ids.map((id) => map.get(id) || id);
  }
  const { error } = await gate.admin.from(table).update({ status: body.status }).in(key, ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, updated: body.ids.length });
}
