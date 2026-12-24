// components/pinnacle/PinnacleSetLockNotice.tsx
//
// On a Disney Pinnacle set page: this set qualifies for a lock event that is open or announced (2026-12-24). Registry
// only (lib/pinnacle/set-locks-view.ts); what the set costs is the checklist below it and /insights/pinnacle-set-locks.

import Link from "next/link"
import { LOCK_REWARD_LABEL, lockEventsForSet, lockTimePT, type LockReward } from "@/lib/pinnacle/set-locks-view"

const ORDER: LockReward[] = ["early_access", "collector_pack", "collector_box", "background"]

export default function PinnacleSetLockNotice({ setName, now }: { setName: string; now: number }) {
  const hits = lockEventsForSet(setName, now)
  if (hits.length === 0) return null
  return (
    <section data-testid="pinnacle-set-lock-notice" style={{ margin: "18px 0", padding: 14, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 8, fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-secondary)" }}>
      {hits.map(({ event, state, sets }) => (
        <div key={event.id} style={{ marginBottom: 10 }}>
          <strong style={{ color: "var(--rpc-text-primary)" }}>
            {event.title}: {state === "open" ? `locks close ${lockTimePT(event.closes)}` : `locks open ${lockTimePT(event.opens)}`}
          </strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {sets.map((s) => (
              <li key={s.variant}>All {s.designs} designs in {s.variant}: {ORDER.filter((w) => s.earns.includes(w)).map((w) => LOCK_REWARD_LABEL[w]).join(", ")}</li>
            ))}
          </ul>
        </div>
      ))}
      <div>Locked pins stay locked for one year. A lock earns an entry, not a pack.</div>
      <Link prefetch={false} href="/insights/pinnacle-set-locks" style={{ color: "var(--rpc-text-primary)" }}>Compare every qualifying set and its cost →</Link>
    </section>
  )
}
