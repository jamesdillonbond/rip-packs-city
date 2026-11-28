// app/(collections)/[collection]/market/page.tsx
// Server shell. Behaviour lives in MarketClient.tsx so the component coverage
// gate measures it — a `page.tsx` is in neither gate's include, so ~1,170 lines
// of filter, sort, pagination and listing-render logic were unmeasured.

import MarketClient from "./MarketClient";
import { getCollection } from "@/lib/collections";
import { ItemMarket } from "@/components/item-collection/ItemViews";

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
