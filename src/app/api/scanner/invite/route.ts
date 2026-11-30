import { NextResponse } from "next/server";
import { HopeCore } from "@/lib/scanner/core";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const phone = HopeCore.normPhone(body?.phone);
    if (!/^09\d{8}$/.test(phone)) return NextResponse.json({ ok: false, message: "查無資料，請確認手機號碼或聯繫學院" });

    const { data, error } = await createServiceRoleClient()
      .from("scanner_whitelist")
      .select("code,name")
      .eq("phone", phone)
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ ok: false, message: "查無資料，請確認手機號碼或聯繫學院" });
    return NextResponse.json({ ok: true, code: data.code, name: data.name });
  } catch (error) {
    console.error("scanner invite API error", error);
    return NextResponse.json({ ok: false, message: "系統忙碌，請稍後再試。" }, { status: 500 });
  }
}
