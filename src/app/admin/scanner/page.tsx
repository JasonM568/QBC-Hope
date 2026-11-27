import { requireRole } from "@/lib/auth-guard";
import Navbar from "@/components/layout/navbar";
import Link from "next/link";
import ScannerManager from "./scanner-manager";

export const metadata = { title: "人生掃描儀後台 | HOPE" };

export default async function ScannerAdminPage() {
  const { profile } = await requireRole(["admin", "master", "tester"]);
  return <div className="min-h-screen"><Navbar userName={profile.display_name} userRole={profile.role as string} />
    <main className="max-w-5xl mx-auto px-4 py-8 pb-24">
      <div className="flex items-center justify-between mb-5"><h1 className="text-2xl font-bold">人生掃描儀後台</h1><Link href="/admin" className="text-sm">← 回管理後台</Link></div>
      <ScannerManager />
    </main></div>;
}
