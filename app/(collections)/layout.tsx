import SupportChatConnected from "@/components/SupportChatConnected"
import SiteFooter from "@/components/SiteFooter"
import GlobalSiteHeader from "@/components/GlobalSiteHeader"

// ── Layout ─────────────────────────────────────────────────────────────────────
// This layout provides the outer shell (styles, sticky header, footer).
// Collection-specific UI (ticker, breadcrumb, header, tabs) is rendered
// by the [collection]/layout.tsx which has access to params.collection.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function CollectionLayout(props: any) {
  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)" }}>
      <style>{`
        /* 2026-10-03: this reset MUST sit in @layer base. Unlayered, it outranks every Tailwind utility
           (cascade layers lose to unlayered rules regardless of specificity), so p-* and m-* classes
           rendered as 0 on every page under it. Tailwind preflight already carries the same reset
           in @layer base; this keeps the declaration where it was, in the layer it must be in. */
        @layer base{*{box-sizing:border-box;margin:0;padding:0;}}
        @keyframes ticker{from{transform:translateX(0)}to{transform:translateX(-50%)}}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.35}}
        @keyframes fadeIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        @keyframes rpc-spin{to{transform:rotate(360deg)}}
        input::placeholder{color:var(--rpc-text-muted)!important;}
        ::-webkit-scrollbar{width:4px}
        ::-webkit-scrollbar-track{background:var(--rpc-surface)}
        ::-webkit-scrollbar-thumb{background:rgba(224,58,47,0.3);border-radius:2px}
        @media(max-width:768px){
          .rpc-main{padding:16px 16px 80px!important;}
          .rpc-coll-tabs{overflow-x:auto;}
          .rpc-chat-fab{bottom:76px!important;}
        }
        /* 2026-12-25 (phone design pass): at phone width the collection header is the switcher and the
           tabs only. The feature ticker of a trading collection and the breadcrumb are not drawn; the
           title row stays in the page for screen readers and crawlers (it is the tab pages' h1) but
           takes no room. Measured at 390 px on /nba-top-shot/overview: content began at 532 px, now ~400. */
        @media(max-width:640px){
          .rpc-coll-ticker[data-ticker-status="live"]{display:none!important;}
          .rpc-coll-crumb{display:none!important;}
          .rpc-coll-titlerow{position:absolute!important;width:1px;height:1px;padding:0!important;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}
        }
        .rpc-coll-tab:hover{background:var(--rpc-surface-hover)!important;color:var(--rpc-text-primary)!important;}
      `}</style>

      <GlobalSiteHeader />
      {props.children}
      <SiteFooter />
      <SupportChatConnected />
    </div>
  )
}
