"use client"

import { useEffect, useRef, useState, type CSSProperties } from "react"
import { isBotUserAgent } from "@/lib/bot-ua"
import { nameList } from "@/lib/share/name-list"
import { FLOW_ADDRESS, fetchWalletRead, peekWalletRead, takeWalletRead, type WalletReadAnswer } from "@/lib/wallet-search/ask-wallet-read"

// "Still reading NBA Top Shot for this wallet, so the numbers below are only what we have so far."
//
// ⛔ EVERY page that counts or adds up a wallet a visitor names mounts this above its numbers (2027-01-01). Twice in two
// days a collector posted a wallet's first seconds as RPC's answer (@TopShotHotShot1, a $0 binder; @JCRLA77, a $25.38
// share card), and each fix covered one page. Rows land in chunks, so "some rows" is never "the wallet": only the read
// record says so (lib/wallet-search/account-read.ts). __tests__/wallet-routes-say-when-a-wallet-is-half-read.test.ts
// fails on a new wallet route nobody has decided this for.
//
// It asks GET /api/public/queue-wallet, queues the read if one is missing (that route holds the caps), and calls
// onChange each time another collection lands, so the page re-reads its own numbers. Nothing unread, or could not tell
// → renders nothing. A non-Flow wallet (Candy, Aptos, a username) → renders nothing.
//
// Mounted only once the numbers are in? Call askWalletRead(wallet) where their fetch starts, or they stand alone for a second.

const POLL_MS = 5_000
const FAST_POLLS = 30 // 2.5 min; a whole-account read took a median 41 s
const SLOW_POLL_MS = 15_000
const MAX_POLLS = FAST_POLLS + 40 // 12.5 min in all
/** A read that ended this recently may have ended while the page was fetching its numbers: have it fetch them again. */
const JUST_FINISHED_MS = 60_000
/** Fired on window with each onChange, for a panel elsewhere on the page that counts the same wallet. */
export const WALLET_READ_EVENT = "rpc:wallet-read"
/** Answers already acted on in this tab: a page that remounts the note on a re-read must not loop. */
const actedOn = new Set<string>()

const covers = (scope: string, slug: string) => scope === "" || scope.split(",").includes(slug)
/** null = the record could not be read just now: not a change, and never "unread". */
const unreadIn = (answer: WalletReadAnswer | null, scope: string): string[] | null =>
  Array.isArray(answer?.unfinished) ? answer.unfinished.filter((u) => covers(scope, u.slug)).map((u) => u.name) : null

export interface WalletReadNoteProps {
  wallet: string | null | undefined
  /** DB slugs of the collections these numbers cover. Absent = the whole account. */
  collections?: readonly string[]
  /** Re-read the page's numbers, quietly: another collection (or the last one) has landed. */
  onChange?: () => void
  /** Told the names still unread, and [] when none are. */
  onUnread?: (names: string[]) => void
  /** false where something else has already started the read (the dashboard's save). */
  queue?: boolean
  style?: CSSProperties
}

export default function WalletReadNote(props: WalletReadNoteProps) {
  const wallet = (props.wallet ?? "").trim().toLowerCase()
  if (!FLOW_ADDRESS.test(wallet)) return null
  // Keyed, so a new wallet or collection starts from "not asked yet", never from the last one's answer.
  return <Note key={`${wallet}|${(props.collections ?? []).join(",")}`} {...props} wallet={wallet} />
}

function Note({ wallet, collections, onChange, onUnread, queue = true, style }: WalletReadNoteProps & { wallet: string }) {
  const scope = (collections ?? []).join(",")
  // Already asked as the page started fetching (askWalletRead): said on the first paint, not a second after the numbers.
  const [names, setNames] = useState<string[]>(() => unreadIn(peekWalletRead(wallet), scope) ?? [])
  const [slow, setSlow] = useState(false)
  const [gaveUp, setGaveUp] = useState(false)
  // The newest callbacks without restarting the poll when the page re-renders.
  const cb = useRef({ onChange, onUnread })
  useEffect(() => {
    cb.current = { onChange, onUnread }
  })

  useEffect(() => {
    // A crawler must not spend chain reads on a page it is only indexing.
    if (isBotUserAgent(navigator.userAgent)) return
    let stopped = false
    let polls = 0
    let seen: string | null = null
    let asked = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const changed = () => {
      cb.current.onChange?.()
      window.dispatchEvent(new CustomEvent(WALLET_READ_EVENT))
    }
    const poll = async () => {
      polls += 1
      const answer = await (takeWalletRead(wallet) ?? fetchWalletRead(wallet))
      if (stopped) return
      const unread = unreadIn(answer, scope)
      if (answer && unread) {
        const ats = Object.entries(answer.reads ?? {}).filter(([slug]) => covers(scope, slug)).map(([slug, r]) => `${slug}@${r?.at ?? ""}`)
        const now = JSON.stringify([unread, ats])
        const justFinished = ats.some((a) => Date.parse(answer.now ?? "") - Date.parse(a.slice(a.indexOf("@") + 1)) < JUST_FINISHED_MS)
        const act = seen !== null ? now !== seen : unread.length === 0 && justFinished && !actedOn.has(wallet + now)
        if (unread.length === 0) actedOn.add(wallet + now)
        if (act) changed()
        seen = now
        setNames(unread)
        cb.current.onUnread?.(unread)
        if (unread.length === 0) return
        if (!asked && queue) {
          asked = true
          fetch("/api/public/queue-wallet", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ wallet }),
          }).catch(() => {})
        }
      } else if (seen === null && polls >= 3) {
        return // the record never answered: this page has nothing to say
      }
      if (polls >= MAX_POLLS) {
        changed()
        setGaveUp(true)
        return
      }
      if (polls === FAST_POLLS) setSlow(true)
      timer = setTimeout(poll, polls < FAST_POLLS ? POLL_MS : SLOW_POLL_MS)
    }
    void poll()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [wallet, scope, queue])

  if (names.length === 0) return null
  return (
    <div
      role="status"
      data-testid="wallet-read-note"
      style={{
        fontSize: 13,
        lineHeight: 1.5,
        color: "var(--rpc-text-primary)",
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border)",
        borderLeft: "3px solid var(--rpc-warning)",
        borderRadius: 6,
        padding: "10px 14px",
        margin: "0 0 16px",
        ...style,
      }}
    >
      {gaveUp
        ? `We couldn’t finish reading ${nameList(names)} for this wallet just now, so the numbers below may be missing some. Try again later.`
        : `Still reading ${nameList(names)} for this wallet, so the numbers below are only what we have so far. ${slow ? "A big collection can take 10 minutes. " : ""}They update by themselves.`}
    </div>
  )
}
