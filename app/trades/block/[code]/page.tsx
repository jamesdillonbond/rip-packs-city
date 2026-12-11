// app/trades/block/[code]/page.tsx
//
// One Trade Block listing (public). Server shell only — no database read here: the surface
// (ListingClient) reads /api/public/trade-block/<code>, whose failure states it renders.
//
// Listing pages are NOINDEX by design: a listing lives 30 days and closes whenever its
// owner trades, so an indexed listing is mostly a stale or dead URL for a searcher, and an
// unresolvable code must never be an indexable duplicate (the seo-unresolvable-slug
// lesson). The browse page (/trades/block) is the indexed surface.

import type { Metadata } from "next";
import { pageShareMetadata } from "@/lib/seo";
import ListingClient from "./ListingClient";

const LISTING_DESCRIPTION =
  "A collector's trade listing on the Rip Packs City Trade Block: what they'd trade and what they want back. Asset for asset, no cash.";
// The same shape proxy.ts opens to signed-out readers. Anything else is not a
// listing URL, so it gets no listing card (the page itself answers not-found).
const LISTING_CODE = /^[a-z0-9]{10}$/;

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return {
    title: "Trade listing",
    description: LISTING_DESCRIPTION,
    alternates: { canonical: `/trades/block/${code}` },
    robots: { index: false, follow: true },
    // 2026-12-10: a listing is what a collector pastes ("here is what I'd
    // trade"). It inherited the layout's share block, and before that the
    // homepage's, so the card never said it was a listing or pointed at it.
    // Still no database read here: the card names the page, not its contents.
    ...(LISTING_CODE.test(code)
      ? pageShareMetadata({ title: "Trade listing", description: LISTING_DESCRIPTION, path: `/trades/block/${code}` })
      : {}),
  };
}

export default async function ListingPage({ params }: Props) {
  const { code } = await params;
  return <ListingClient code={code} />;
}
