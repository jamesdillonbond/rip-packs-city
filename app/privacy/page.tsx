import Link from "next/link";
import type { Metadata } from "next";
import RpcLogo from "@/components/RpcLogo";
import SiteFooter from "@/components/SiteFooter";
import { pageShareMetadata } from "@/lib/seo"

export function generateMetadata(): Metadata {
  return {
    title: "Privacy Policy",
    alternates: { canonical: "https://www.rippackscity.com/privacy" },
    description:
      "How Rip Packs City collects, stores, and uses data — in plain English. Vendors, choices, cookies, and contact for deletion requests.",
    // 2026-12-10: the page's own og:url, the current card (?v=2) and a twitter block.
    // Before, twitter:title was the root's, so the link showed the homepage's title on X.
    ...pageShareMetadata({
      title: "Privacy Policy",
      brandJoin: "dash",
      description:
        "Plain-English privacy policy for Rip Packs City: what we collect, what we don't, where it's stored, and your choices.",
      path: "/privacy",
    }),
  };
}

export default function PrivacyPage() {
  return (
    <div
      style={{
        background: "var(--rpc-surface)",
        color: "var(--rpc-text-primary)",
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <PageHeader />

      <main style={{ flex: 1, padding: "48px 24px 80px" }}>
        <div style={{ maxWidth: 720, margin: "0 auto" }}>
          <Breadcrumb current="Privacy" />

          <h1
            style={{
              fontFamily: "var(--font-display)",
              fontWeight: 800,
              fontSize: 32,
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              color: "var(--rpc-text-primary)",
              margin: "16px 0 24px",
              lineHeight: 1.15,
            }}
          >
            Privacy Policy
          </h1>

          <p
            style={{
              fontSize: 16,
              lineHeight: 1.6,
              color: "var(--rpc-text-primary)",
              margin: "0 0 8px",
            }}
          >
            This policy explains what Rip Packs City collects, why, where it&apos;s
            stored, and what choices you have. Plain English. If anything here is
            unclear, email <a href="mailto:rippackscity@gmail.com" style={{ color: "var(--rpc-text-primary)", textDecoration: "underline", textDecorationColor: "var(--rpc-red)" }}>rippackscity@gmail.com</a> or reach out at{" "}
            <a
              href="https://twitter.com/RipPacksCity"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--rpc-text-primary)", textDecoration: "underline", textDecorationColor: "var(--rpc-red)" }}
            >
              @RipPacksCity
            </a>{" "}
            on X.
          </p>

          <Section title="What we collect">
            If you sign in, we receive your email address from Supabase&apos;s
            magic-link authentication so we can identify your saved profile
            across devices. If you add a wallet address or a marketplace username
            to your profile, we store that public identifier and read publicly
            available on-chain and marketplace data about it. RPC never asks for
            your keys, never holds your collectibles, and never moves, sells or
            spends anything on its own. Connecting a Flow wallet is optional and
            happens in two places: claiming a giveaway pack, where you sign to
            show the wallet is yours, and finishing a trade, which you approve in
            your own wallet. We receive that wallet&apos;s public address. The
            connection opens through Flow&apos;s wallet picker and, on a phone,
            WalletConnect.
            If you use the AI concierge, your messages and our responses
            are processed by Anthropic&apos;s Claude API to generate replies, and
            we store the conversation (your messages, our replies, the page you
            were on, and your account email if you were signed in) for 90 days
            so we can debug the assistant and act on feedback; feedback you
            explicitly submit through it is kept until it has been addressed.
            Our team reads those transcripts. You can delete your own chat
            history from the chat menu at any time. If
            you save wallets, pin trophy moments, or fill out your bio, that
            information is stored against your user account. If you redeem a
            physical reward, we collect the shipping address you give us for
            that delivery only. If you add physical cards to your account, we
            store what you save: which cards, how many, which printing, any packs
            you log, the sealed products you list and what you say you paid for
            them, and the cert number of a graded slab. The card scanner reads
            a card or slab label on your own device, and the photo never leaves
            it; we receive only the text it read. Your physical cards are private
            unless you choose to show them on your public profile, and a cert
            number is never shown there. Sealed products and what you paid are
            never shown to anyone else. If you tell us a slab listed by someone
            else is yours, we use the photo you email us only to settle that, and
            we ask the other collector about the slab without saying who asked.
            Page views, clicks on
            marketplace links, and browser error reports (the error message,
            a stack trace, the page path, and a truncated browser type) are
            recorded with your browser&apos;s user agent and the referring page,
            and are used only to debug errors and understand which features are
            used. Where we rate-limit anonymous requests we keep a one-way hash
            of the IP address, never the address itself.
          </Section>

          <Section title="What we do not collect">
            We do not collect payment information. Rip Packs City does not process
            purchases at all &mdash; there is no cart, no checkout and no in-app
            buying. Listing links take you out to the collection&apos;s own
            marketplace, where any transaction happens entirely on their
            infrastructure; your card or crypto details never touch our servers.
            We do not collect, sell, or rent your personal
            data to advertisers. We do not run third-party advertising trackers.
            We do not collect data on minors and the platform is not directed at
            users under 18.
          </Section>

          <Section title="Where it's stored">
            User accounts and saved data live in Supabase (a managed Postgres
            database hosted in US-East). The platform is served by Vercel, whose
            Analytics and Speed Insights measure page performance without
            cookies or cross-site identifiers. Error
            telemetry is first-party: browser errors are posted to our own
            endpoint and stored in Supabase with the rest of your data, and no
            third-party error collector runs. AI concierge messages route through
            Anthropic. Email (sign-in links, verification, alerts and digests you
            opt into) is sent through Resend, which receives your address and the
            message. Since November 2026 the emails we send carry a small
            image that tells us, through Resend, whether a message was opened
            and when. We use that only to see which emails are useful and to
            stop sending the ones nobody reads; it is never shared or used for
            advertising. We do not use click-tracking links: a link in our
            email goes straight to the page it names. Alerts you choose to receive on Telegram are delivered by
            Telegram. Cloudflare Workers proxy a small number of public
            marketplace API calls. When you add a graded slab, its cert number,
            and nothing about you, is sent to PSA to confirm the card and grade.
            None of these vendors receive more than the
            data necessary to perform their function, and none sells it.
            Retention: feature-usage events 31 days; concierge transcripts 90
            days; anonymous page-view telemetry 180 days; daily holdings
            snapshots 90 days; events and records tied to your account for as
            long as the account exists.
          </Section>

          <Section title="How we use it">
            Your email is used to log you in and, if you opt in, to send
            occasional product updates. Your saved wallets are used to render
            your private dashboard and your public profile (if you choose to
            make one public). Your AI concierge inputs are used in real time to
            generate responses; we don&apos;t train any model on your messages.
            Aggregate, anonymized usage data is used to improve the platform.
          </Section>

          <Section title="Your choices">
            You can remove your saved wallets, your bio, your pinned trophies and
            your concierge chat history yourself at any time, from the Profile
            page and the chat menu. You can also delete your account and
            everything stored against it from the Profile page (Edit profile →
            Delete account); it takes effect immediately. If you would rather
            we do it, email rippackscity@gmail.com, message us at @RipPacksCity on X, or
            ask the concierge to pass the request to the team; we complete
            those within 30 days and confirm when done. Aggregate counts that no longer identify you
            may persist. You can opt out of product emails at any
            time via the unsubscribe link in any email we send. We honor Global
            Privacy Control and Do Not Track signals on the site (see Cookies
            below). Those are signals your browser sends to a website, so they
            cannot reach an email: to avoid the open image described under
            &ldquo;Where it&apos;s stored&rdquo;, turn off remote images in
            your mail app (most apps offer it, and some block or pre-load them
            by default), or unsubscribe. We do
            not sell or share personal information for advertising, and we have
            no financial incentive tied to your data.
          </Section>

          <Section title="Cookies and storage">
            We use a Supabase auth cookie to keep you signed in, and a short-lived
            (60-second) cookie that caches the result of your sign-in check so we
            don&apos;t re-run it on every request; it holds your email address and
            an expiry and nothing else. When you ask for a sign-in email we
            also set a cookie, for up to one hour, that holds only the address
            of the page you were on, so signing in can bring you back to it; it
            is removed when you sign in. We use
            localStorage on your device to remember UI preferences (like
            dismissing the welcome modal) &mdash; those never leave your browser.
            To understand how the site is used, we also keep two random,
            first-party identifiers that are sent with our own page-view and
            usage events: a per-visit id (cleared when you close the tab) and a
            visitor id in localStorage that lets us count a returning browser
            as one visitor. Neither is derived from your device, shared with
            anyone, or used for advertising. If your browser sends Global
            Privacy Control or Do Not Track, we don&apos;t create or send the
            visitor id; clearing your site data removes both. We also note, in
            localStorage, how this browser first found us (the campaign tag or
            referring page and the page you landed on); if you create an
            account it is saved to your account once, so we can tell which
            channels bring collectors in. It is skipped under Global Privacy
            Control or Do Not Track. We do not use
            third-party tracking cookies.
          </Section>

          <Section title="Children">
            Rip Packs City is intended for users 18 and older. We do not
            knowingly collect data from children under 13.
          </Section>

          <Section title="Changes">
            We&apos;ll update this policy as the platform evolves. Material
            changes will be flagged on the home page or via email if we have one
            for you.
          </Section>

          <Section title="Contact">
            Questions, access or deletion requests: email <a href="mailto:rippackscity@gmail.com" style={{ color: "var(--rpc-text-primary)", textDecoration: "underline", textDecorationColor: "var(--rpc-red)" }}>rippackscity@gmail.com</a> or reach out at{" "}
            <a
              href="https://twitter.com/RipPacksCity"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--rpc-text-primary)", textDecoration: "underline", textDecorationColor: "var(--rpc-red)" }}
            >
              @RipPacksCity
            </a>{" "}
            on X. The platform is operated by Rip Packs City LLC, an Oregon
            limited liability company.
          </Section>

          <LastUpdated text="Last updated: December 24, 2026. Changed: what we keep when you add physical cards, that a slab's cert number is checked with PSA, and where you can connect a Flow wallet (see What we collect and Where it's stored)." />
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}

function PageHeader() {
  return (
    <header
      style={{
        background: "var(--rpc-surface)",
        borderBottom: "1px solid var(--rpc-border)",
        position: "sticky",
        top: 0,
        zIndex: 100,
        backdropFilter: "blur(20px)",
      }}
    >
      <div
        style={{
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          padding: "0 20px",
          height: 56,
          display: "flex",
          alignItems: "center",
          gap: 16,
        }}
      >
        <Link prefetch={false}
          href="/"
          style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none" }}
        >
          <RpcLogo size={32} />
        </Link>
        <Link prefetch={false}
          href="/"
          style={{
            marginLeft: "auto",
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "var(--rpc-text-secondary)",
            textDecoration: "none",
          }}
        >
          &larr; Back
        </Link>
      </div>
    </header>
  );
}

function Breadcrumb({ current }: { current: string }) {
  return (
    <div
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 11,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: "var(--rpc-text-secondary)",
      }}
    >
      <Link prefetch={false}
        href="/"
        style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}
      >
        RPC
      </Link>
      <span style={{ margin: "0 8px" }}>&rsaquo;</span>
      <span style={{ color: "var(--rpc-text-secondary)" }}>{current}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: 32 }}>
      <h2
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 700,
          fontSize: 18,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          color: "var(--rpc-text-secondary)",
          margin: "0 0 12px",
        }}
      >
        {title}
      </h2>
      <p
        style={{
          fontSize: 16,
          lineHeight: 1.6,
          color: "var(--rpc-text-primary)",
          margin: 0,
        }}
      >
        {children}
      </p>
    </section>
  );
}

function LastUpdated({ text }: { text: string }) {
  return (
    <p
      style={{
        marginTop: 48,
        fontFamily: "var(--font-mono)",
        fontSize: 11,
        color: "var(--rpc-text-secondary)",
        letterSpacing: "0.06em",
      }}
    >
      {text}
    </p>
  );
}
