// app/admin/layout.tsx
// Every /admin page is an operator tool: proxy.ts lets /admin/* through signed
// out and each tool asks for RPC_ADMIN_TOKEN before it reads anything, so the
// served HTML is an empty shell. Until 2026-12-23 that shell inherited the root
// layout's `index, follow` and the home page's title — a search engine that
// reached /admin (robots.txt disallows `/admin/`, which does not match the bare
// `/admin`) was told to index it under the site's own name. This layout is the
// one place the whole section is marked noindex; an admin page must not export
// a `robots` of its own (pinned by __tests__/admin-pages-are-noindex.test.ts).
import type { Metadata } from "next";
import { BRAND_TITLE_TEMPLATE } from "@/lib/seo";

export const metadata: Metadata = {
  title: { absolute: "Admin | Rip Packs City", template: BRAND_TITLE_TEMPLATE },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
