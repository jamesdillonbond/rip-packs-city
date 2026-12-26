// app/(collections)/[collection]/overview/page.tsx
//
// Server shell. The overview lives in CollectionOverviewClient so the COMPONENT coverage
// gate measures it — `app/**/page.tsx` matches neither gate's include, and this page carries
// the three-way "read failed / no rows / no NAMEABLE rows" distinction that deep-audit D11,
// R1 and R4 each fixed one layer of. All of it was pinned only by source greps until now.
//
// Reading `params` here also removes the client's `useParams()`, so the slug arrives as a
// plain prop and the client is renderable by a test without a router.

import CollectionOverviewClient from "./CollectionOverviewClient";
import { Suspense } from "react";
import { CollectionMarketCapTile } from "@/components/entity/MarketCapTile";
import { getCollectionByUrlSlug } from "@/lib/collection-slug";
import { readCollectionStatsForPage } from "@/lib/collection-stats/read";
import { logFailedRead } from "@/lib/api/logged-bounded-read";
import PaniniPropertyGrid from "@/components/collection/PaniniPropertyGrid";
import CandyBrowseStrip from "@/components/candy/CandyBrowseStrip";
import WeekTopLinesStrip from "@/components/allday/WeekTopLinesStrip";
import CandyPropertyGrid from "@/components/collection/CandyPropertyGrid";
import { getCollection } from "@/lib/collections";
import { ItemOverview } from "@/components/item-collection/ItemViews";

export default async function OverviewPage({
  params,
}: {
  params: Promise<{ collection: string }>;
}) {
  const { collection } = await params;
  // 2026-11-28: ITEM-grain collections (MFL, BALLERZ) have no editions, so none of the edition
  // overview applies; they render their own sales / comparable-price view (registry switch).
  const registry = getCollection(collection);
  if (registry?.grain === "item") return <ItemOverview collection={registry} />;
  // Market cap is a server read (bounded, Suspense-wrapped) handed to the client as
  // a slot, so a slow read never holds the overview. An unknown slug gets no tile.
  const dbSlug = getCollectionByUrlSlug(collection)?.dbSlug ?? null;
  const marketCapSlot = dbSlug ? (
    <>
      {/* 2026-12-24: the way into Candy's ~390 collections, above everything else on its overview. */}
      {collection === "candy-mlb" ? (
        <Suspense fallback={null}>
          <CandyBrowseStrip collection={collection} />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <CollectionMarketCapTile collectionDbSlug={dbSlug} />
      </Suspense>
      {/* 2026-12-24: with no new Moments since May, the football is what changes each week on this collection. */}
      {collection === "nfl-all-day" ? (
        <Suspense fallback={null}>
          <WeekTopLinesStrip />
        </Suspense>
      ) : null}
    </>
  ) : null;
  // Review E2 (2026-10-13): the KPI band's first paint comes from the server —
  // the same read the client's live refresh makes (lib/collection-stats/read.ts)
  // — so a crawler and a first frame carry the numbers instead of em-dashes.
  // The segment is ISR (overview/layout.tsx, 1 h), so the client STILL
  // refreshes on mount; the seed is only ever the first frame. A failed read
  // seeds null: the client then renders exactly what it renders today (its own
  // read, its own three-way honesty), and ISR never caches a claim out of a
  // failure (#33) because null IS the absence.
  // 2026-11-26: "What Panini covers" — leagues and entertainment brands, a server slot like the market cap
  // tile (a failed read renders nothing; the client keeps its Products link).
  const coverageSlot = collection === "panini-blockchain" ? (
    <Suspense fallback={null}>
      <PaniniPropertyGrid collection={collection} />
    </Suspense>
  ) : collection === "candy-mlb" ? (
    // "What Candy covers" — MLB, DC, NASCAR, WWE … from each collection's own brand code (20261126201654).
    <Suspense fallback={null}>
      <CandyPropertyGrid collection={collection} />
    </Suspense>
  ) : null;
  let initialStats: Record<string, unknown> | null = null;
  const seed = await readCollectionStatsForPage(collection);
  if (seed.ok) initialStats = seed.stats;
  // 2026-12-26: with its cause. The line said only "stats seed unavailable", at info level, so a seed that failed
  // on every regeneration left nothing to tell a timeout from a broken function. The client still reads live.
  else if (seed.kind === "unavailable") logFailedRead("overview/page/stats-seed", seed.error);
  return (
    <CollectionOverviewClient
      collection={collection}
      marketCapSlot={marketCapSlot}
      coverageSlot={coverageSlot}
      initialStats={initialStats as never}
    />
  );
}
