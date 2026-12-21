// /sealed's chrome (2026-12-21, launch day). The page shipped with no layout, so a signed-out visitor met a bare
// board: no logo home, no search, no footer. Same pieces as app/insights/layout.tsx (header, skip-link anchor,
// footer, the concierge) — without the wallet band and email capture, which are about digital collectibles.
import FunnelTracker from "@/components/FunnelTracker"
import GlobalSiteHeader from "@/components/GlobalSiteHeader"
import SiteFooter from "@/components/SiteFooter"
import { PageContentAnchor } from "@/components/SkipToContent"
import SupportChatConnected from "@/components/SupportChatConnected"

export default function SealedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <FunnelTracker eventType="insights_view" perPath />
      <GlobalSiteHeader />
      <PageContentAnchor />
      {children}
      <SiteFooter />
      <SupportChatConnected />
    </>
  )
}
