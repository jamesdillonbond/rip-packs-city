import type { Metadata } from "next";
import { BRAND_TITLE_TEMPLATE } from "@/lib/seo";
import GlobalSiteHeader from "@/components/GlobalSiteHeader";
import { PageContentAnchor } from "@/components/SkipToContent";
import LiveChallengeBanner from "@/components/challenges/LiveChallengeBanner";

export const metadata: Metadata = {
  // R31: object + template, so a dashboard sub-page with its own title (Email
  // notifications, 11-06) keeps the brand suffix.
  title: { absolute: "Dashboard | Rip Packs City", template: BRAND_TITLE_TEMPLATE },
  description:
    "Your collector intelligence dashboard — saved wallets, trophy case, market pulse, and personalized deals.",
  robots: { index: false, follow: true },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  // ⚠ This was `return children` while the bottom nav was mounted ad hoc, and
  // that is why Pack History had none: of the six routes under /dashboard only
  // `page.tsx` and `api-keys` mounted the bar themselves, so /dashboard/packs —
  // the surface Trevor screenshotted — /dashboard/history, /dashboard/alerts and
  // /dashboard/notifications had no bottom nav at all (measured 2026-09-12).
  // The bar now lives in the ROOT layout, mounted exactly once, so there is
  // nothing to add here. Do not re-add it: two fixed bottom bars stack invisibly.
  //
  // ⚠ 2026-09-28: the same gap existed for the SITE HEADER, and Trevor
  // screenshotted it — /dashboard (the "My Binder" tab) had no top bar at all:
  // no logo home, no search, no sign-in pill. GlobalSiteHeader was only mounted
  // by the (collections), teams and moment layouts.
  return (
    <>
      <GlobalSiteHeader />
      <PageContentAnchor />
      {/* 2026-12-12 (Trevor: "clear CTA and visibility on the homepage and dashboard"): every live
          trophy challenge, on every dashboard tab. Renders nothing when none is open. */}
      <LiveChallengeBanner surface="dashboard" />
      {children}
    </>
  );
}
