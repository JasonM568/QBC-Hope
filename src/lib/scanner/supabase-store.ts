import { createServiceRoleClient } from "@/lib/supabase/server";

export type ScannerTable = "codes" | "users" | "devices" | "logs";
type Row = Record<string, unknown>;
const names: Record<ScannerTable, string> = {
  codes: "scanner_codes", users: "scanner_users", devices: "scanner_devices", logs: "scanner_logs",
};
const keys: Record<ScannerTable, string> = { codes: "code", users: "uid", devices: "token", logs: "id" };
const toDb = (row: Row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [
  ({ plusExp: "plus_exp", refCount: "ref_count", lastSeen: "last_seen", isTest: "is_test", birthMonth: "birth_month" } as Record<string, string>)[k] || k,
  v === "" && ["exp", "plusExp", "until", "days", "lastSeen"].includes(k) ? null : v,
]));
const fromDb = (row: Row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [
  ({ plus_exp: "plusExp", ref_count: "refCount", last_seen: "lastSeen", is_test: "isTest", birth_month: "birthMonth" } as Record<string, string>)[k] || k,
  v ?? "",
]));

// HopeCore's storage contract is synchronous. Load a request-local snapshot, then
// replay its writes in order before returning the API response.
export async function createScannerStore() {
  const db = createServiceRoleClient();
  const data = {} as Record<ScannerTable, Row[]>;
  data.logs = []; // HopeCore only inserts logs; it never reads them.
  for (const table of ["codes", "users", "devices"] as ScannerTable[]) {
    const rows: Row[] = [];
    for (let start = 0; ; start += 1000) {
      const { data: page, error } = await db.from(names[table]).select("*").range(start, start + 999);
      if (error) throw error;
      rows.push(...(page || []).map(fromDb));
      if (!page || page.length < 1000) break;
    }
    data[table] = rows;
  }
  const { data: settingsRows, error: settingsError } = await db.from("scanner_settings").select("key,value");
  if (settingsError) throw settingsError;
  const config = Object.fromEntries((settingsRows || []).map(({ key, value }) => [key, value]));
  const writes: Array<() => Promise<void>> = [];
  const store = {
    settings: () => config,
    all: (table: ScannerTable) => data[table].slice(),
    find: (table: ScannerTable, predicate: (row: Row) => boolean) => {
      const obj = data[table].find(predicate);
      return obj ? { row: String(obj[keys[table]]), obj } : null;
    },
    insert: (table: ScannerTable, obj: Row) => {
      data[table].push(obj);
      writes.push(async () => {
        const { error } = await db.from(names[table]).insert(toDb(obj));
        if (error) throw error;
      });
    },
    update: (table: ScannerTable, row: string, patch: Row) => {
      const obj = data[table].find((item) => String(item[keys[table]]) === String(row));
      if (!obj) throw new Error(`Missing ${table} row ${row}`);
      Object.assign(obj, patch);
      writes.push(async () => {
        const { error } = await db.from(names[table]).update(toDb(patch)).eq(keys[table], row);
        if (error) throw error;
      });
    },
    remove: (table: ScannerTable, row: string) => {
      const index = data[table].findIndex((item) => String(item[keys[table]]) === String(row));
      if (index >= 0) data[table].splice(index, 1);
      writes.push(async () => {
        const { error } = await db.from(names[table]).delete().eq(keys[table], row);
        if (error) throw error;
      });
    },
    flush: async () => { while (writes.length) await writes.shift()!(); },
    claimCode: async (code: string, now: number) => {
      const { data: claimed, error } = await db.rpc("scanner_claim_code", { p_code: code, p_now: now });
      if (error) throw error;
      const row = fromDb(claimed as Row);
      const local = data.codes.find((item) => item.code === code);
      if (local) Object.assign(local, row);
      return row;
    },
    bumpReferral: async (ownerUid: string, now: number, refNeed: number, rewardTier: string, rewardDays: number) => {
      const { data: updated, error } = await db.rpc("scanner_bump_referral", {
        p_owner_uid: ownerUid, p_now: now, p_ref_need: refNeed, p_reward_tier: rewardTier, p_reward_days: rewardDays,
      });
      if (error?.message === "OWNER_NOT_FOUND") return null;
      if (error) throw error;
      const row = fromDb(updated as Row);
      const local = data.users.find((item) => item.uid === ownerUid);
      if (local) Object.assign(local, row);
      return row;
    },
    refundCode: async (code: string) => {
      // Supabase's update API cannot express used = used - 1. Compare-and-swap
      // preserves concurrent increments while best-effort restoring a failed claim.
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data: row, error } = await db.from("scanner_codes").select("used").eq("code", code).single();
        if (error || !row || row.used <= 0) return false;
        const { data: changed, error: updateError } = await db.from("scanner_codes")
          .update({ used: row.used - 1 }).eq("code", code).eq("used", row.used).select("code").maybeSingle();
        if (updateError) return false;
        if (changed) return true;
      }
      return false;
    },
  };
  return store;
}
