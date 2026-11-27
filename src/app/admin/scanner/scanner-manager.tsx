"use client";

import { useCallback, useEffect, useState } from "react";

type Setting = { key: string; label: string; value: string };
type Entry = { code?: string; uid?: string; name?: string; phone?: string; kind?: string; cap?: number; used?: number; tier?: string; source?: string; status: string };
type Stats = { total: number; advanced: number; newToday: number; active: number; logs: number; sources: { source: string; count: number }[]; heard: { source: string; count: number }[] };
const field = "w-full border rounded px-3 py-2 bg-background";
const button = "rounded bg-amber-500 text-black px-4 py-2 font-semibold disabled:opacity-50";

async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "讀取失敗");
  return data;
}

export default function ScannerManager() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [codes, setCodes] = useState<Entry[]>([]);
  const [users, setUsers] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [tab, setTab] = useState<"codes" | "users">("codes");
  const [form, setForm] = useState({ kind: "個人", tier: "註冊", count: "10", cap: "30", days: "", until: "", devices: "2", source: "", custom: "", note: "" });
  const [generated, setGenerated] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([json("/api/admin/scanner/settings"), json("/api/admin/scanner/stats"), json("/api/admin/scanner/status")]);
      setSettings(a.settings); setStats(b); setCodes(c.codes); setUsers(c.users);
    } catch (error) { setMessage(String(error)); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  async function createCodes(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const result = await json("/api/admin/scanner/codes", { method: "POST", body: JSON.stringify(form) });
      setGenerated(result.codes.join("\n")); setMessage(`已產生 ${result.codes.length} 組碼`); await refresh();
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  }
  async function saveSetting(setting: Setting) {
    setBusy(true); setMessage("");
    try {
      await json("/api/admin/scanner/settings", { method: "PUT", body: JSON.stringify({ key: setting.key, value: setting.value }) });
      setMessage(`已儲存 ${setting.label}`); await refresh();
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  }
  async function updateStatus(status: "啟用" | "停用") {
    const ids = Object.entries(selected).filter(([, value]) => value).map(([id]) => id);
    if (!ids.length) { setMessage("請先勾選資料"); return; }
    setBusy(true); setMessage("");
    try {
      await json("/api/admin/scanner/status", { method: "POST", body: JSON.stringify({ table: tab, ids, status }) });
      setSelected({}); setMessage(`已將 ${ids.length} 筆設為${status}`); await refresh();
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  }
  const entries = tab === "codes" ? codes : users;
  return <div className="space-y-10">
    {message && <p role="status" className="rounded border border-amber-500 p-3">{message}</p>}
    <section><h2 className="text-xl font-semibold mb-3">統計</h2>
      {stats && <><div className="grid grid-cols-2 md:grid-cols-5 gap-3">{([ ["結緣總人數", stats.total], ["進階人數", stats.advanced], ["今天新增", stats.newToday], ["近 7 天活躍", stats.active], ["使用紀錄", stats.logs] ] as const).map(([label, value]) => <div className="rounded border p-3" key={label}><div className="text-sm text-muted-foreground">{label}</div><div className="text-2xl font-bold">{value}</div></div>)}</div>
      <h3 className="font-semibold mt-4">各來源人數</h3><div className="flex flex-wrap gap-2 mt-2">{stats.sources.map((item) => <span className="border rounded px-3 py-1" key={item.source}>{item.source}：{item.count}</span>)}</div>
      <h3 className="font-semibold mt-4">得知管道</h3><div className="flex flex-wrap gap-2 mt-2">{stats.heard.map((item) => <span className="border rounded px-3 py-1" key={item.source}>{item.source}：{item.count}</span>)}</div></>}
    </section>
    <section><h2 className="text-xl font-semibold mb-3">產生結緣碼</h2><form onSubmit={createCodes} className="grid md:grid-cols-2 gap-3">
      {([ ["kind", "類型", "select", ["個人", "團體"]], ["tier", "開通層級", "select", ["註冊", "進階"]], ["count", "產生數量", "number"], ["cap", "團體碼可註冊人數", "number"], ["days", "有效天數（空白＝永久）", "number"], ["until", "或到期日", "date"], ["devices", "每人裝置上限", "number"], ["source", "來源標籤", "text"], ["note", "備註", "text"] ] as const).map(([key, label, type, options]) => <label key={key} className={key === "cap" && form.kind !== "團體" ? "hidden" : "block"}><span className="block text-sm mb-1">{label}</span>{type === "select" ? <select className={field} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })}>{options?.map((option) => <option key={option}>{option}</option>)}</select> : <input className={field} type={type} min={type === "number" ? "0" : undefined} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />}</label>)}
      <label className="md:col-span-2"><span className="block text-sm mb-1">自訂碼（一行一組；填入後忽略數量）</span><textarea className={field} rows={3} value={form.custom} onChange={(event) => setForm({ ...form, custom: event.target.value })} /></label>
      <button className={button} disabled={busy}>產生結緣碼</button></form>
      {generated && <textarea aria-label="已產生的結緣碼" className={`${field} mt-3 font-mono`} rows={Math.min(12, generated.split("\n").length + 1)} readOnly value={generated} />}
    </section>
    <section><h2 className="text-xl font-semibold mb-3">設定值</h2><div className="space-y-3">{settings.map((setting) => <div key={setting.key} className="grid md:grid-cols-[1fr_1fr_auto] items-end gap-2 border-b pb-3"><label><span className="block text-sm">{setting.label} <code>{setting.key}</code></span><input className={field} value={setting.value} onChange={(event) => setSettings(settings.map((item) => item.key === setting.key ? { ...item, value: event.target.value } : item))} /></label><div className="text-xs text-muted-foreground">{setting.key === "consentVersion" ? "儲存後公開頁會讀取新版本；改版本前請確認告知文字。" : ""}</div><button className={button} disabled={busy} onClick={() => saveSetting(setting)}>儲存</button></div>)}</div></section>
    <section><h2 className="text-xl font-semibold mb-3">結緣碼與使用者</h2><div className="flex gap-2 mb-3"><button className="border rounded px-3 py-2" onClick={() => { setTab("codes"); setSelected({}); }}>結緣碼</button><button className="border rounded px-3 py-2" onClick={() => { setTab("users"); setSelected({}); }}>使用者</button><button className="border rounded px-3 py-2" disabled={busy} onClick={() => updateStatus("啟用")}>啟用選取</button><button className="border rounded px-3 py-2" disabled={busy} onClick={() => updateStatus("停用")}>停用選取</button></div>
      <p className="text-sm text-muted-foreground mb-2">顯示最近 200 筆{tab === "codes" ? "結緣碼" : "使用者"}。</p>
      <div className="overflow-auto max-h-[500px] border rounded"><table className="w-full text-sm"><thead><tr><th>選取</th><th>{tab === "codes" ? "結緣碼" : "姓名"}</th><th>{tab === "codes" ? "名額" : "手機"}</th><th>層級</th><th>來源</th><th>狀態</th></tr></thead><tbody>{entries.map((entry) => { const id = tab === "codes" ? entry.code! : entry.uid!; return <tr className="border-t" key={id}><td className="p-2"><input aria-label={`選取 ${id}`} type="checkbox" checked={!!selected[id]} onChange={(event) => setSelected({ ...selected, [id]: event.target.checked })} /></td><td className="p-2">{tab === "codes" ? entry.code : entry.name}</td><td className="p-2">{tab === "codes" ? `${entry.used}/${entry.cap}` : entry.phone}</td><td className="p-2">{entry.tier}</td><td className="p-2">{entry.source}</td><td className="p-2">{entry.status}</td></tr>; })}</tbody></table></div>
    </section>
  </div>;
}
