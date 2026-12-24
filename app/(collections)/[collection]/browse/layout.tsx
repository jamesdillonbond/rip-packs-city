import type { Metadata } from "next"
import type { ReactNode } from "react"
import { notFound } from "next/navigation"
import { collectionHasPage, getCollection } from "@/lib/collections"
import { NOT_FOUND_METADATA, pageMetadata } from "@/lib/seo"

// The catalogue browser (2026-12-24). Only a collection whose registry `pages` names "browse" has it (Candy today);
// for any other the URL never existed, so it is a real 404 rather than the "isn't available" shell. The gate is in
// the layout because a layout is awaited before the first flush: the 404 is a 404, not a 200 that says so.
type Props = { params: Promise<{ collection: string }> }

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { collection: id } = await props.params
  const collection = getCollection(id)
  if (!collection || !collectionHasPage(id, "browse")) return NOT_FOUND_METADATA
  return pageMetadata("browse", collection.label, collection.id)
}

export default async function BrowseLayout(props: Props & { children: ReactNode }) {
  const { collection: id } = await props.params
  if (!collectionHasPage(id, "browse")) notFound()
  return <>{props.children}</>
}
