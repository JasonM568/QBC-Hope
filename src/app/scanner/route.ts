import { readFile } from "node:fs/promises";
import path from "node:path";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  let html = await readFile(path.join(process.cwd(), "src/app/scanner/scanner.html"), "utf8");
  const { data } = await createServiceRoleClient().from("scanner_settings").select("value").eq("key", "consentVersion").single();
  if (data?.value) {
    const version = JSON.stringify(data.value).replace(/</g, "\\u003c");
    html = html.replace('<script src="/scanner/config.js"></script>', `<script src="/scanner/config.js"></script><script>window.SCANNER_CONFIG.CONSENT_VERSION=${version}</script>`);
  }
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
