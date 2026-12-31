// lib/share/snapshot-within.ts
//
// How long a share page's <head> waits for the collection snapshot (2026-12-11).
//
// /share/<wallet> builds its metadata from two reads: the owner's handle and
// the collection snapshot. The snapshot decides exactly one thing in the head —
// whether an address RPC has not indexed is `noindex`. For a large wallet the
// snapshot took 2.4 to 20.5 s cold (five seeded wallets, 12-10), and the whole
// response waited for it, so a link-preview fetcher gave up before it saw a
// single tag: no title, no card.
//
// The head now waits at most SHARE_METADATA_SNAPSHOT_BOUND_MS. A snapshot that
// has not answered by then is reported as a read that did NOT answer
// (`ok: false`) — never as an empty wallet — which is the state the page
// already keeps indexable ("a FAILED read keeps a real card indexable"). The
// slow wallets are the large, indexed ones, so that is also the right answer.
// The page body is not bounded: it shares the same read and streams when it
// lands (app/share/[wallet]/loading.tsx is the boundary that lets the head go
// out first). The card image carries the numbers and does its own read.

import { startDeadline } from "@/lib/analytics/late-deadline"

export const SHARE_METADATA_SNAPSHOT_BOUND_MS = 2_500

export interface SnapshotRead<T> {
  data: T | null
  ok: boolean
}

/** `read` if it settles within `boundMs`; otherwise `{ data: null, ok: false }`. Never rejects. */
export function snapshotWithin<T>(
  read: Promise<SnapshotRead<T>>,
  boundMs: number = SHARE_METADATA_SNAPSHOT_BOUND_MS,
): Promise<SnapshotRead<T>> {
  return new Promise((resolve) => {
    const stopDeadline = startDeadline(boundMs, () => resolve({ data: null, ok: false }))
    read.then(
      (v) => { stopDeadline(); resolve(v) },
      () => { stopDeadline(); resolve({ data: null, ok: false }) },
    )
  })
}
