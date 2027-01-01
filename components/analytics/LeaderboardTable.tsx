"use client"

import { useMemo } from "react"
import Link from "next/link"
import type { AnalyticsLeaderboardRow, SalesLeaderboardRow } from "@/lib/analytics-types"
import { useResolveUsernames } from "@/lib/analytics/username-resolver"

// LeaderboardTable handles both loans (lender/borrower) and sales (buyer/seller)
// leaderboards. The two RPCs return slightly different field names for the
// activity-count + volume columns, so we accept either shape and fall back
// between them at render time.
export type LeaderboardDisplayRow = (
  AnalyticsLeaderboardRow | SalesLeaderboardRow
) & {
  username: string
}

export type LeaderboardRole = "lender" | "borrower" | "buyer" | "seller"

interface LeaderboardTableProps {
  rows: LeaderboardDisplayRow[]
  /** Which side of the market the table ranks. (Was `role` — a reserved ARIA attribute name on a JSX element, 2026-10-13.) */
  party: LeaderboardRole
  window: string
}

function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0"
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`
  return `$${n.toFixed(0)}`
}

function truncate(addr: string): string {
  const a = (addr || "").toLowerCase()
  if (!a.startsWith("0x")) return a
  if (a.length <= 10) return a
  return a.slice(0, 6) + "…" + a.slice(-4)
}

function identicon(addr: string): string {
  const hex = (addr || "").replace(/[^0-9a-f]/gi, "").slice(-6) || "10b981"
  return `#${hex}`
}

const TITLE: Record<LeaderboardRole, string> = {
  lender: "Top Lenders",
  borrower: "Top Borrowers",
  buyer: "Top Buyers",
  seller: "Top Sellers",
}

const BADGE: Record<LeaderboardRole, string> = {
  lender: "Capital deployed",
  borrower: "Liquidity sourced",
  buyer: "Capital deployed",
  seller: "Volume sold",
}

const COUNT_LABEL: Record<LeaderboardRole, string> = {
  lender: "Loans",
  borrower: "Loans",
  buyer: "Sales",
  seller: "Sales",
}

const ACCENT: Record<LeaderboardRole, string> = {
  lender: "border-emerald-500/30 text-emerald-400",
  borrower: "border-sky-500/30 text-sky-400",
  buyer: "border-emerald-500/30 text-emerald-400",
  seller: "border-amber-500/30 text-amber-400",
}

function activityCount(r: LeaderboardDisplayRow): number {
  const loan = (r as AnalyticsLeaderboardRow).loan_count
  const sale = (r as SalesLeaderboardRow).sale_count
  return Number(loan ?? sale ?? 0)
}

function volumeUsd(r: LeaderboardDisplayRow): number {
  const principal = (r as AnalyticsLeaderboardRow).total_principal_usd
  const sales = (r as SalesLeaderboardRow).total_volume_usd
  return Number(principal ?? sales ?? 0)
}

export default function LeaderboardTable({ rows, party: role, window }: LeaderboardTableProps) {
  const addrs = useMemo(() => rows.map((r) => r.addr), [rows])
  const resolved = useResolveUsernames(addrs)

  return (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] flex flex-col">
      <div className="flex items-center justify-between p-4 border-b border-[color:var(--rpc-border)]">
        <div>
          <h3 className="font-semibold text-[color:var(--rpc-text-primary)]">{TITLE[role]}</h3>
          <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)] font-semibold mt-0.5">
            {window}
          </div>
        </div>
        <span
          className={`rounded border px-2 py-0.5 text-[10px] uppercase tracking-wider font-semibold ${ACCENT[role]}`}
        >
          {BADGE[role]}
        </span>
      </div>
      {/* 2026-09-25: overflow-auto (not -y only) + a min table width — at 390 px
          the seven columns compressed until cells touched ("$1.7k$150.37—",
          "314$994.24"; true-mobile sweep). A phone now scrolls the table
          sideways instead of reading crushed columns. */}
      <div className="overflow-auto" style={{ maxHeight: 420 }}>
        {rows.length === 0 ? (
          <div className="p-6 text-center text-sm text-[color:var(--rpc-text-muted)]">
            No {role} activity in this window yet.
          </div>
        ) : (
          <table className="w-full text-sm" style={{ minWidth: 640 }}>
            <thead className="sticky top-0 bg-[var(--rpc-surface)] backdrop-blur">
              <tr className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)] border-b border-[color:var(--rpc-border)]">
                <th scope="col" className="py-2 px-3 text-left font-semibold w-8">#</th>
                <th scope="col" className="py-2 px-3 text-left font-semibold">Wallet</th>
                <th scope="col" className="py-2 px-3 text-right font-semibold">{COUNT_LABEL[role]}</th>
                <th scope="col" className="py-2 px-3 text-right font-semibold">Volume</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const truncated = truncate(r.addr)
                // Prefer the wallet_usernames mapping (NBA Top Shot canonical
                // handle) over the saved_wallets nickname; both fall back to
                // a truncated 0x display.
                const resolvedName = resolved[r.addr.toLowerCase()]
                const display =
                  resolvedName ||
                  (r.username && r.username !== truncated ? r.username : null) ||
                  truncated
                return (
                <tr key={r.addr} className="border-b border-[color:var(--rpc-border-subtle)] last:border-b-0">
                  <td className="py-2.5 px-3 text-[color:var(--rpc-text-muted)] tabular-nums">{r.rank}</td>
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-5 w-5 rounded-full flex-shrink-0 ring-1 ring-[color:var(--rpc-border)]"
                        style={{ background: identicon(r.addr) }}
                      />
                      <div className="min-w-0">
                        <Link
                          prefetch={false}
                          href={`/analytics/wallets/${r.addr}`}
                          className="text-[color:var(--rpc-text-secondary)] truncate hover:text-emerald-400 transition-colors block"
                          title={r.addr}
                        >
                          {display}
                        </Link>
                        {display !== truncated ? (
                          <div className="text-[10px] text-[color:var(--rpc-text-muted)] font-mono truncate">
                            {truncated}
                          </div>
                        ) : null}
                      </div>
                      {r.is_returning ? (
                        <span className="ml-auto rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider font-semibold text-emerald-400 flex-shrink-0">
                          Repeat
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right text-[color:var(--rpc-text-secondary)] tabular-nums">
                    {activityCount(r)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[color:var(--rpc-text-primary)] tabular-nums font-medium">
                    {formatUsd(volumeUsd(r))}
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
