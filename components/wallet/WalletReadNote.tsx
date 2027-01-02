"use client"

import { useEffect, useRef, useState, type CSSProperties } from "react"
import { isBotUserAgent } from "@/lib/bot-ua"
import { nameList } from "@/lib/share/name-list"
import { readWait } from "@/lib/wallet-search/read-wait"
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
// Until the first answer is in it says it is checking. Numbers alone read as final, and they can beat the answer: live,
// Analytics painted "$0.00, 0 moments" for a wallet never read, then the note. To show that line less often, call
// askWalletRead(wallet) where the page starts fetching its numbers.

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
  /** false on a page a member opens every day, whose totals carry their own "so far". */
  sayChecking?: boolean
  style?: CSSProperties
}

export default function WalletReadNote(props: WalletReadNoteProps) {
  const wallet = (props.wallet ?? "").trim().toLowerCase()
  if (!FLOW_ADDRESS.test(wallet)) return null
  // Keyed, so a new wallet or collection starts from "not asked yet", never from the last one's answer.
  return <Note key={`${wallet}|${(props.collections ?? []).join(",")}`} {...props} wallet={wallet} />
}

function Note({ wallet, collections, onChange, onUnread, queue = true, sayChecking = true, style }: WalletReadNoteProps & { wallet: string }) {
  const scope = (collections ?? []).join(",")
  // Already asked as the page started fetching (askWalletRead): said on the first paint, not a second after the numbers.
  const [names, setNames] = useState<string[]>(() => unreadIn(peekWalletRead(wallet), scope) ?? [])
  const [checking, setChecking] = useState(() => sayChecking && unreadIn(peekWalletRead(wallet), scope) === null && typeof navigator !== "undefined" && !isBotUserAgent(navigator.userAgent))
  const [howLong, setHowLong] = useState("")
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
        setChecking(false)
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
        setChecking(false)
        return // the record never answered: this page has nothing to say
      }
      const wait = readWait(polls)
      if (wait.ms === null || wait.catchUp) changed()
      if (wait.ms === null) {
        setGaveUp(true)
        return
      }
      setHowLong(wait.says)
      timer = setTimeout(poll, wait.ms)
    }
    void poll()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [wallet, scope, queue])

  if (names.length === 0 && !checking) return null
  return (
    <div
      role="status"
      data-testid={names.length ? "wallet-read-note" : "wallet-read-checking"}
      style={{
        fontSize: 13,
        lineHeight: 1.5,
        color: "var(--rpc-text-primary)",
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border)",
        borderLeft: names.length ? "3px solid var(--rpc-warning)" : "3px solid var(--rpc-border)",
        borderRadius: 6,
        padding: "10px 14px",
        margin: "0 0 16px",
        ...style,
      }}
    >
      {names.length === 0
        ? "Checking that we have read all of this wallet…"
        : gaveUp
        ? `We couldn’t finish reading ${nameList(names)} for this wallet just now, so the numbers below may be missing some. Try again later.`
        : `Still reading ${nameList(names)} for this wallet, so the numbers below are only what we have so far. ${howLong}They update by themselves.`}
    </div>
  )
}
