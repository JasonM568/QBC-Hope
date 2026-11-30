import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requireApiAdmin } from "@/lib/admin-api";
import { HopeCore } from "@/lib/scanner/core";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const gate = await requireApiAdmin();
  if ("error" in gate) return gate.error;

  try {
    const form = await request.formData();
    const file = form.get("file");
    const batch = String(form.get("batch") ?? "").trim();
    const tier = String(form.get("tier") ?? "註冊");
    const daysInput = String(form.get("days") ?? "").trim();
    const devicesInput = String(form.get("devices") ?? "2").trim();

    if (!(file instanceof File) || !/\.(xlsx|csv)$/i.test(file.name)) throw new Error("請上傳 .xlsx 或 .csv 名單檔案");
    if (file.size > 5 * 1024 * 1024) throw new Error("名單檔案不可超過 5 MB");
    if (!batch) throw new Error("請填寫批次名稱");
    if (tier !== "註冊" && tier !== "進階") throw new Error("開通層級格式錯誤");
    if (daysInput && (!/^\d+$/.test(daysInput) || !Number.isSafeInteger(Number(daysInput)) || Number(daysInput) < 1)) throw new Error("有效天數須為正整數，或留空表示永久");
    if (!/^\d+$/.test(devicesInput) || !Number.isSafeInteger(Number(devicesInput)) || Number(devicesInput) < 1) throw new Error("每人裝置上限須為正整數");

    const bytes = await file.arrayBuffer();
    const workbook = file.name.toLowerCase().endsWith(".csv")
      ? XLSX.read(new TextDecoder("utf-8", { fatal: true }).decode(bytes), { type: "string" })
      : XLSX.read(bytes, { type: "array" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error("檔案沒有工作表");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" });
    const byPhone = new Map<string, { name: string; phone: string }>();
    let total = 0;
    let duplicatesSkipped = 0;
    for (const row of rows) {
      if (!Array.isArray(row) || !row.some((value) => String(value ?? "").trim())) continue;
      const name = String(row[0] ?? "").trim();
      const phone = HopeCore.normPhone(row[1]);
      if (!/^09\d{8}$/.test(phone)) continue;
      total++;
      if (byPhone.has(phone)) duplicatesSkipped++;
      byPhone.set(phone, { name, phone });
    }

    const now = Date.now();
    let created = 0;
    for (const person of Array.from(byPhone.values())) {
      let code = "";
      for (let attempt = 0; attempt < 10; attempt++) {
        const candidate = HopeCore.genCode(() => randomInt(0, 0x100000000) / 0x100000000);
        const { error } = await gate.admin.from("scanner_codes").insert({
          code: candidate,
          kind: "個人",
          cap: 1,
          used: 0,
          tier,
          days: daysInput ? Number(daysInput) : null,
          until: null,
          devices: Number(devicesInput),
          source: `WHITELIST:${batch}`,
          status: "啟用",
          owner: null,
          created: now,
          note: `指定名單：${batch}`,
          is_test: false,
        });
        if (!error) { code = candidate; break; }
        if (error.code !== "23505") throw error;
      }
      if (!code) throw new Error("產生結緣碼時遇到重複，請重試");

      const { error: whitelistError } = await gate.admin.from("scanner_whitelist").upsert({
        phone: person.phone,
        name: person.name,
        batch,
        code,
        created: now,
      }, { onConflict: "phone" });
      if (whitelistError) {
        await gate.admin.from("scanner_codes").delete().eq("code", code);
        throw whitelistError;
      }
      created++;
    }

    return NextResponse.json({ ok: true, total, created, duplicatesSkipped });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "匯入失敗" }, { status: 400 });
  }
}
