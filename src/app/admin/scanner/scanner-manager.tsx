"use client";

import { useCallback, useEffect, useState } from "react";

type Setting = { key: string; label: string; value: string };
type Entry = { id?: string; code?: string; uid?: string; name?: string; phone?: string; kind?: string; cap?: number; used?: number; tier?: string; source?: string; status: string; is_test?: boolean };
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
  const [filter, setFilter] = useState<"formal" | "test" | "all">("formal");
  const [includeTest, setIncludeTest] = useState(false);
  const [form, setForm] = useState({ kind: "個人", tier: "註冊", count: "10", cap: "30", days: "", until: "", devices: "2", source: "", custom: "", note: "", isTest: false });
  const [whitelist, setWhitelist] = useState({ batch: "", tier: "註冊", days: "", devices: "2" });
  const [whitelistFile, setWhitelistFile] = useState<File | null>(null);
  const [generated, setGenerated] = useState("");
  const [developerCodes, setDeveloperCodes] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([json("/api/admin/scanner/settings"), json(`/api/admin/scanner/stats?includeTest=${includeTest ? "1" : "0"}`), json(`/api/admin/scanner/status?filter=${filter}`)]);
      setSettings(a.settings); setStats(b); setCodes(c.codes); setUsers(c.users);
    } catch (error) { setMessage(String(error)); }
  }, [filter, includeTest]);
  useEffect(() => { void refresh(); }, [refresh]);
  async function createCodes(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const result = await json("/api/admin/scanner/codes", { method: "POST", body: JSON.stringify(form) });
      setGenerated(result.codes.join("\n")); setMessage(`已產生 ${result.codes.length} 組碼`); await refresh();
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  }
  async function uploadWhitelist(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      if (!whitelistFile) throw new Error("請選擇名單檔案");
      const body = new FormData();
      body.append("file", whitelistFile);
      body.append("batch", whitelist.batch);
      body.append("tier", whitelist.tier);
      body.append("days", whitelist.days);
      body.append("devices", whitelist.devices);
      const response = await fetch("/api/admin/scanner/whitelist", { method: "POST", body });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "名單匯入失敗");
      setMessage(`名單總筆數 ${result.total}、成功產生 ${result.created} 組結緣碼、同批重複手機蓋掉 ${result.duplicatesSkipped} 筆。`);
      await refresh();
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
  async function testCodes(action: "seed" | "developer" | "clear") {
    if (action === "clear" && !window.confirm("確定清除全部測試資料？這會刪除所有測試使用者、裝置、紀錄和測試碼。")) return;
    setBusy(true); setMessage("");
    try {
      const result = await json("/api/admin/scanner/test-codes", { method: "POST", body: JSON.stringify({ action }) });
      if (action === "seed") setMessage(`新增 ${result.created.length} 組；已存在略過 ${result.skipped.length} 組。${result.skipped.join("、")}`);
      if (action === "developer") { setDeveloperCodes((prev) => [...prev, result.code]); setMessage("開發者測試碼已產生，不會影響其他已產生的開發者測試碼（最多可同時 10 組有效）。完整字串僅此頁顯示，請立即複製保存。"); }
      if (action === "clear") { setDeveloperCodes([]); setMessage(`已清除測試資料：使用者 ${result.removed.users}、碼 ${result.removed.codes}、裝置 ${result.removed.devices}、紀錄 ${result.removed.logs}；正式碼及使用者數量未變。`); }
      await refresh();
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  }
  const entries = tab === "codes" ? codes : users;
  return <div className="space-y-10">
    {message && <p role="status" className="rounded border border-amber-500 p-3">{message}</p>}
    <section><div className="flex gap-3 items-center mb-3"><h2 className="text-xl font-semibold">統計</h2><label className="text-sm"><input type="checkbox" checked={includeTest} onChange={(event) => setIncludeTest(event.target.checked)} /> 顯示測試資料</label></div>
      {stats && <><div className="grid grid-cols-2 md:grid-cols-5 gap-3">{([ ["結緣總人數", stats.total], ["進階人數", stats.advanced], ["今天新增", stats.newToday], ["近 7 天活躍", stats.active], ["使用紀錄", stats.logs] ] as const).map(([label, value]) => <div className="rounded border p-3" key={label}><div className="text-sm text-muted-foreground">{label}</div><div className="text-2xl font-bold">{value}</div></div>)}</div>
      <h3 className="font-semibold mt-4">各來源人數</h3><div className="flex flex-wrap gap-2 mt-2">{stats.sources.map((item) => <span className="border rounded px-3 py-1" key={item.source}>{item.source}：{item.count}</span>)}</div>
      <h3 className="font-semibold mt-4">得知管道</h3><div className="flex flex-wrap gap-2 mt-2">{stats.heard.map((item) => <span className="border rounded px-3 py-1" key={item.source}>{item.source}：{item.count}</span>)}</div></>}
    </section>
    <section><h2 className="text-xl font-semibold mb-3">產生結緣碼</h2><form onSubmit={createCodes} className="grid md:grid-cols-2 gap-3">
      {([ ["kind", "類型", "select", ["個人", "團體"]], ["tier", "開通層級", "select", ["註冊", "進階"]], ["count", "產生數量", "number"], ["cap", "團體碼可註冊人數", "number"], ["days", "有效天數（空白＝永久）", "number"], ["until", "或到期日", "date"], ["devices", "每人裝置上限", "number"], ["source", "來源標籤", "text"], ["note", "備註", "text"] ] as const).map(([key, label, type, options]) => <label key={key} className={key === "cap" && form.kind !== "團體" ? "hidden" : "block"}><span className="block text-sm mb-1">{label}</span>{type === "select" ? <select className={field} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })}>{options?.map((option) => <option key={option}>{option}</option>)}</select> : <input className={field} type={type} min={type === "number" ? "0" : undefined} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />}</label>)}
      <label className="md:col-span-2"><span className="block text-sm mb-1">自訂碼（一行一組；填入後忽略數量）</span><textarea className={field} rows={3} value={form.custom} onChange={(event) => setForm({ ...form, custom: event.target.value })} /></label>
      <label className="md:col-span-2"><input type="checkbox" checked={form.isTest} onChange={(event) => setForm({ ...form, isTest: event.target.checked, source: event.target.checked ? "DEV-TEST" : "" })} /> 標記為測試碼（來源自動設為 DEV-TEST）</label>
      <button className={button} disabled={busy}>產生結緣碼</button></form>
      {generated && <textarea aria-label="已產生的結緣碼" className={`${field} mt-3 font-mono`} rows={Math.min(12, generated.split("\n").length + 1)} readOnly value={generated} />}
    </section>
    <section><h2 className="text-xl font-semibold mb-3">指定名單</h2>
      <form onSubmit={uploadWhitelist} className="grid md:grid-cols-2 gap-3">
        <label className="block"><span className="block text-sm mb-1">名單檔案（前兩欄為姓名、手機）</span><input className={field} type="file" accept=".xlsx,.csv" required onChange={(event) => setWhitelistFile(event.target.files?.[0] ?? null)} /></label>
        <label className="block"><span className="block text-sm mb-1">批次名稱</span><input className={field} type="text" required value={whitelist.batch} onChange={(event) => setWhitelist({ ...whitelist, batch: event.target.value })} /></label>
        <label className="block"><span className="block text-sm mb-1">開通層級</span><select className={field} value={whitelist.tier} onChange={(event) => setWhitelist({ ...whitelist, tier: event.target.value })}><option>註冊</option><option>進階</option></select></label>
        <label className="block"><span className="block text-sm mb-1">有效天數（空白＝永久）</span><input className={field} type="number" min="1" value={whitelist.days} onChange={(event) => setWhitelist({ ...whitelist, days: event.target.value })} /></label>
        <label className="block"><span className="block text-sm mb-1">每人裝置上限</span><input className={field} type="number" min="1" required value={whitelist.devices} onChange={(event) => setWhitelist({ ...whitelist, devices: event.target.value })} /></label>
        <div className="md:col-span-2"><button className={button} disabled={busy}>上傳名單並產生專屬碼</button></div>
      </form>
    </section>
    <section><h2 className="text-xl font-semibold mb-3">開發測試碼</h2><div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => testCodes("seed")}>一鍵產生測試碼組</button>
      <button className={button} disabled={busy} onClick={() => testCodes("developer")}>產生新開發者測試碼（最多同時 10 組）</button>
      <button className="rounded border border-red-500 text-red-500 px-4 py-2" disabled={busy} onClick={() => testCodes("clear")}>清除全部測試資料</button>
    </div>{developerCodes.length > 0 && <div className="mt-3 space-y-2">{developerCodes.map((code) => <div className="border border-amber-500 rounded p-3 flex items-center gap-3" key={code}><p>開發者測試碼（只在本次顯示）：<code>{code}</code></p><button className="underline" onClick={() => navigator.clipboard.writeText(code)}>複製</button></div>)}</div>}</section>
    <section><h2 className="text-xl font-semibold mb-3">設定值</h2><div className="space-y-3">{settings.map((setting) => <div key={setting.key} className="grid md:grid-cols-[1fr_1fr_auto] items-end gap-2 border-b pb-3"><label><span className="block text-sm">{setting.label} <code>{setting.key}</code></span><input className={field} value={setting.value} onChange={(event) => setSettings(settings.map((item) => item.key === setting.key ? { ...item, value: event.target.value } : item))} /></label><div className="text-xs text-muted-foreground">{setting.key === "consentVersion" ? "儲存後公開頁會讀取新版本；改版本前請確認告知文字。" : ""}</div><button className={button} disabled={busy} onClick={() => saveSetting(setting)}>儲存</button></div>)}</div></section>
    <section><h2 className="text-xl font-semibold mb-3">結緣碼與使用者</h2><div className="flex flex-wrap gap-2 mb-3"><button className="border rounded px-3 py-2" onClick={() => { setTab("codes"); setSelected({}); }}>結緣碼</button><button className="border rounded px-3 py-2" onClick={() => { setTab("users"); setSelected({}); }}>使用者</button><select aria-label="資料篩選" className="border rounded px-3 py-2 bg-background" value={filter} onChange={(event) => { setFilter(event.target.value as "formal" | "test" | "all"); setSelected({}); }}><option value="formal">只看正式</option><option value="test">只看測試</option><option value="all">全部</option></select><button className="border rounded px-3 py-2" disabled={busy} onClick={() => updateStatus("啟用")}>啟用選取</button><button className="border rounded px-3 py-2" disabled={busy} onClick={() => updateStatus("停用")}>停用選取</button></div>
      <p className="text-sm text-muted-foreground mb-2">顯示最近 200 筆{tab === "codes" ? "結緣碼" : "使用者"}。</p>
      <div className="overflow-auto max-h-[500px] border rounded"><table className="w-full text-sm"><thead><tr><th>選取</th><th>{tab === "codes" ? "結緣碼" : "姓名"}</th><th>{tab === "codes" ? "名額" : "手機"}</th><th>層級</th><th>來源</th><th>狀態</th></tr></thead><tbody>{entries.map((entry) => { const id = tab === "codes" ? entry.id || entry.code! : entry.uid!; return <tr className="border-t" key={id}><td className="p-2"><input aria-label={`選取 ${id}`} type="checkbox" checked={!!selected[id]} onChange={(event) => setSelected({ ...selected, [id]: event.target.checked })} /></td><td className="p-2">{tab === "codes" ? entry.code : entry.name}{entry.is_test && <span className="ml-2 rounded bg-amber-500/20 px-2 py-1 text-xs text-amber-600">測試</span>}</td><td className="p-2">{tab === "codes" ? `${entry.used}/${entry.cap}` : entry.phone}</td><td className="p-2">{entry.tier}</td><td className="p-2">{entry.source}</td><td className="p-2">{entry.status}</td></tr>; })}</tbody></table></div>
    </section>
  </div>;
}
