import LoadingState from "@/components/ui/LoadingState"

// Route-level boundary (2026-12-11). The page awaits a collection snapshot that
// takes up to ~20 s cold for a large wallet; without a boundary the whole
// response — the <head> included — waited for it, and a link-preview fetcher
// gave up before reading a tag. With it, the head goes out as soon as
// generateMetadata answers (bounded: lib/share/snapshot-within.ts) and the card
// streams in when the snapshot lands.
//
// ⚠ This segment must not gain a redirect() or notFound() in the PAGE: after a
// boundary those answer HTTP 200 with a streamed redirect row, not a 3xx / 404
// (measured on /moment/[id] — __tests__/seo-search-console-2026-09-06-pins).
export default function Loading() {
  return <LoadingState />
}
