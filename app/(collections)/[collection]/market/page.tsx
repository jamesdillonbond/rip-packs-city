// app/(collections)/[collection]/market/page.tsx
// Server shell. Behaviour lives in MarketClient.tsx so the component coverage
// gate measures it — a `page.tsx` is in neither gate's include, so ~1,170 lines
// of filter, sort, pagination and listing-render logic were unmeasured.

import MarketClient from "./MarketClient";
import { getCollection } from "@/lib/collections";
import { ItemMarket } from "@/components/item-collection/ItemViews";
import { mflViewFrom, mflViewHref } from "@/components/item-collection/MflNav";
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo";
import type { Metadata } from "next";

// 2026-12-24: MFL's Clubs and Packs are sections of its Market tab (?view=), each with its own title and
// address. Every other collection, and MFL's Players section, keeps the layout's metadata: nothing is read
// from searchParams there, so those pages render exactly as before.
const MFL_VIEW_META = {
  clubs: { title: "MFL Clubs by Division, City and Country", description: "Browse MFL Clubs by division, city and country, with what each division's Clubs sell for and when a Club last sold." },
  packs: { title: "MFL Packs: Prices, Resale and Returns", description: "Every MFL Pack type: what MFL charges, what sealed Packs resell for, what openings returned, and the Players not pulled yet." },
  sales: { title: "MFL Sales: Players, Clubs and Packs", description: "Every recorded MFL sale on Flow, by type and Player rating: price, listing or offer, and when." },
} as const;

export async function generateMetadata(props: {
  params: Promise<{ collection: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { collection } = await props.params;
  const registry = getCollection(collection);
  if (registry?.id === "ballerz" && (await props.searchParams).kind === "versus") {
    // One address for every pair: 9,902 Ballerz make 49 million of them.
    return {
      title: "Compare Two Ballerz — Ratings, Looks & Streetball Odds",
      description: "Put two Ballerz side by side: ratings, rarity, looks, Pickup salary, and who wins at H-O-R-S-E and Rumble by the Streetball contracts' own rules.",
      alternates: { canonical: "/ballerz/market?kind=versus" },
    };
  }
  if (registry?.id === "ballerz" && (await props.searchParams).kind === "pickup") {
    return {
      title: "BALLERZ 3-on-3 Odds — Who Wins a Streetball Pickup Game",
      description: "Pick three Ballerz a side, lace their Sneakerz, and see who wins a Streetball Pickup game by the contract's own rules, with the salary cap and squad lifts counted.",
      alternates: { canonical: "/ballerz/market?kind=pickup" },
    };
  }
  if (registry?.id !== "mfl") return {};
  const view = mflViewFrom(await props.searchParams);
  if (view === "players") return {};
  const m = MFL_VIEW_META[view];
  const url = mflViewHref(view);
  const image = "/api/og/collection?id=mfl";
  return {
    ...m,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, ...m, url, images: [image] },
    twitter: { ...TWITTER_INHERITED, ...m, images: [image] },
  };
}

export default async function MarketPage(props: {
  params: Promise<{ collection: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { collection } = await props.params;
  // 2026-11-28: ITEM-grain collections (MFL, BALLERZ): a sales browser / catalog, not listings.
  const registry = getCollection(collection);
  if (registry?.grain === "item") return <ItemMarket collection={registry} searchParams={await props.searchParams} />;
  return <MarketClient />;
}
