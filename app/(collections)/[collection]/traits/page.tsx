// app/(collections)/[collection]/traits/page.tsx
//
// The Traits tab (2026-12-24): BALLERZ only today (the registry's `pages` decides; every other
// collection gets the layout's "isn't available" shell). Rendered per request on purpose: its
// data is cached for an hour inside the readers, which never cache a failed read, so a stored
// page can never hold "couldn't load".

import { collectionHasPage } from "@/lib/collections"
import { BallerzTraitsTab } from "@/components/item-collection/BallerzTraitViews"

export const dynamic = "force-dynamic"

export default async function TraitsPage(props: { params: Promise<{ collection: string }> }) {
  const { collection } = await props.params
  if (!collectionHasPage(collection, "traits")) return null
  return <BallerzTraitsTab />
}
