"use client"

// Bring a collection in from another app (2026-12-24). The file is read in the browser; card identities go up in batches
// to be matched, the collector sees exactly what will be saved, and nothing is written until they tap Add. A line that
// could be two cards is never guessed. A save that stops part-way says how far it got; importing again is safe because a
// save sets counts instead of adding to them.

import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { mergeChosen, parseCollectionCsv, planImport, SKIP_COPY, type ImportMatch, type ImportPlan, type SkipReason } from "@/lib/physical/collection-import"
import { SCAN_GAMES, type ScanGame } from "@/lib/physical/card-scan"

const MATCH_BATCH = 250
const SAVE_BATCH = 500
const FIRST = 8
const GAME_LABEL: Record<ScanGame, string> = { pokemon: "Pokémon", pokemon_jp: "Pokémon Japan", one_piece: "One Piece", lorcana: "Lorcana", riftbound: "Riftbound" }
const SOURCE_LABEL = { tcgplayer: "TCGplayer app export", collectr: "Collectr export", other: "CSV" } as const

type Step =
  | { step: "pick" }
  | { step: "matching"; done: number; of: number }
  | { step: "review"; plan: ImportPlan; source: keyof typeof SOURCE_LABEL; lines: number; skipped: Partial<Record<SkipReason, number>> }
  | { step: "saving"; done: number; of: number }
  | { step: "done"; added: number; updated: number; unchanged: number }
  | { step: "error"; message: string }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const h2: React.CSSProperties = { ...mono, fontSize: 13, margin: "18px 0 6px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`, background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})
const n = (x: number) => x.toLocaleString("en-US")

type Posted =
  | { ok: true; body: Record<string, unknown> }
  /** refused: the route answered no, so nothing in this batch was written. Otherwise we cannot know. */
  | { ok: false; refused: boolean; message: string }

async function post(body: unknown): Promise<Posted> {
  let res: Response
  try {
    res = await fetch("/api/physical/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  } catch {
    return { ok: false, refused: false, message: "Lost the connection. Check it and try again." }
  }
  const refused = res.status >= 400 && res.status < 500
  try {
    const b = (await res.json()) as Record<string, unknown>
    if (res.ok && b?.ok === true) return { ok: true, body: b }
    return { ok: false, refused, message: typeof b?.error === "string" ? b.error : "Something went wrong. Try again." }
  } catch {
    return { ok: false, refused, message: "The answer came back unreadable. Try again." }
  }
}

/** What is true about the profile after a save batch failed with `done` cards already in. */
function savedSoFar(done: number, refused: boolean): string {
  const again = "It's safe to import the same file again."
  if (refused) return done === 0 ? "Nothing was saved." : `The first ${n(done)} cards were saved. ${again}`
  return done === 0 ? `We can't tell if any cards were saved. ${again}` : `The first ${n(done)} cards were saved, and we can't tell about the rest. ${again}`
}

function Cards({ rows, ticked, onTick, testId }: { rows: ImportPlan["ready"]; ticked?: Set<string>; onTick?: (key: string) => void; testId: string }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <ul data-testid={testId} style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {(all ? rows : rows.slice(0, FIRST)).map((c) => (
          <li key={c.key} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
            <label style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", minHeight: 44, cursor: onTick ? "pointer" : "default" }}>
              {onTick ? <input type="checkbox" checked={ticked?.has(c.key) ?? false} onChange={() => onTick(c.key)} style={{ width: 20, height: 20 }} /> : null}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, overflowWrap: "anywhere" }}>{c.name}</span>
                <span style={{ ...muted, fontSize: 11 }}>{[c.set_name, c.card_number, c.printing].filter(Boolean).join(" · ")}</span>
                {onTick ? <span style={{ ...muted, fontSize: 11, display: "block" }}>Your file: {c.wrote}</span> : null}
              </span>
              <span style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)" }}>×{c.quantity}</span>
            </label>
          </li>
        ))}
      </ul>
      {rows.length > FIRST ? <button type="button" onClick={() => setAll((v) => !v)} style={{ ...btn(), fontSize: 12, marginTop: 6 }}>{all ? "Show fewer" : `Show all ${n(rows.length)}`}</button> : null}
    </>
  )
}

export default function CollectionImport() {
  const [s, setS] = useState<Step>({ step: "pick" })
  const [game, setGame] = useState<ScanGame | "">("")
  const [ticked, setTicked] = useState<Set<string>>(new Set())

  const read = useCallback(async (file: File | undefined) => {
    if (!file) return
    setTicked(new Set())
    let text: string
    try {
      text = await file.text()
    } catch {
      return setS({ step: "error", message: "Couldn't open that file. Try another." })
    }
    const parsed = parseCollectionCsv(text, game || null)
    if (!parsed.ok) return setS({ step: "error", message: parsed.error })
    const matches = new Map<number, ImportMatch>()
    for (let at = 0; at < parsed.rows.length; at += MATCH_BATCH) {
      setS({ step: "matching", done: at, of: parsed.rows.length })
      const r = await post({ action: "match", rows: parsed.rows.slice(at, at + MATCH_BATCH) })
      // One failed batch stops the import: a gap would show those cards as "no match".
      if (!r.ok) return setS({ step: "error", message: `${r.message} Nothing was saved.` })
      const got = r.body.matches
      if (!Array.isArray(got)) return setS({ step: "error", message: "Couldn't match those cards. Nothing was saved." })
      for (const m of got as ImportMatch[]) matches.set(at + m.i, m)
    }
    setS({ step: "review", plan: planImport(parsed.rows, matches), source: parsed.source, lines: parsed.lines, skipped: parsed.skipped })
  }, [game])

  const chosen = useMemo(() => (s.step === "review" ? mergeChosen(s.plan, ticked) : []), [s, ticked])
  const save = useCallback(async () => {
    const cards = chosen
    let added = 0
    let updated = 0
    let unchanged = 0
    for (let at = 0; at < cards.length; at += SAVE_BATCH) {
      setS({ step: "saving", done: at, of: cards.length })
      const r = await post({ action: "save", cards: cards.slice(at, at + SAVE_BATCH) })
      if (!r.ok) return setS({ step: "error", message: `${r.message} ${savedSoFar(at, r.refused)}` })
      added += Number(r.body.added)
      updated += Number(r.body.updated)
      unchanged += Number(r.body.unchanged)
    }
    setS({ step: "done", added, updated, unchanged })
  }, [chosen])

  const again = <button type="button" onClick={() => setS({ step: "pick" })} style={btn()}>Choose another file</button>
  return (
    <div data-testid="collection-import" aria-live="polite">
      {s.step === "pick" ? (
        <>
          <label style={{ ...muted, display: "block", marginBottom: 12 }}>
            If your file doesn&apos;t name the game
            <select value={game} onChange={(e) => setGame(e.target.value as ScanGame | "")} style={{ ...mono, display: "block", marginTop: 4, minHeight: 44, fontSize: 14, borderRadius: 8, padding: "0 10px", border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }}>
              <option value="">It does, or I&apos;m not sure</option>
              {SCAN_GAMES.map((g) => <option key={g} value={g}>{GAME_LABEL[g]}</option>)}
            </select>
          </label>
          <label style={{ ...btn(true), display: "inline-flex", alignItems: "center" }}>
            Choose a CSV file
            <input data-testid="import-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = "" }} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
          </label>
        </>
      ) : null}
      {s.step === "matching" ? <p data-testid="import-matching" style={muted}>Matching {n(s.done)} of {n(s.of)}…</p> : null}
      {s.step === "saving" ? <p data-testid="import-saving" style={muted}>Saving {n(s.done)} of {n(s.of)}…</p> : null}
      {s.step === "error" ? <><p data-testid="import-error" role="alert" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{s.message}</p>{again}</> : null}
      {s.step === "done" ? (
        <>
          <p data-testid="import-done" style={{ ...muted, fontSize: 14, color: "var(--rpc-text-primary)" }}>
            {n(s.added)} added{s.updated ? `, ${n(s.updated)} ${s.updated === 1 ? "count" : "counts"} updated` : ""}{s.unchanged ? `, ${n(s.unchanged)} already up to date` : ""}.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Link href="/cards" style={{ ...btn(true), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>See my cards</Link>
            {again}
          </div>
        </>
      ) : null}
      {s.step === "review" ? (
        <>
          <p data-testid="import-summary" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>
            {SOURCE_LABEL[s.source]}, {n(s.lines)} {s.lines === 1 ? "line" : "lines"}. Nothing is saved yet.
          </p>
          {s.plan.ready.length > 0 ? <><h2 style={h2}>Matched · {n(s.plan.ready.length)}</h2><Cards testId="import-ready" rows={s.plan.ready} /></> : null}
          {s.plan.check.length > 0 ? (
            <>
              <h2 style={h2}>Check these · {n(s.plan.check.length)}</h2>
              <p style={muted}>Same name and number, but your file&apos;s set name isn&apos;t ours. Tick the ones that are right.</p>
              <Cards testId="import-check" rows={s.plan.check} ticked={ticked} onTick={(k) => setTicked((t) => { const x = new Set(t); if (!x.delete(k)) x.add(k); return x })} />
            </>
          ) : null}
          {s.plan.unmatched.length > 0 ? (
            <details style={{ marginTop: 18 }}>
              <summary data-testid="import-unmatched" style={{ ...muted, minHeight: 44, display: "list-item", cursor: "pointer", color: "var(--rpc-text-secondary)" }}>{n(s.plan.unmatched.length)} {s.plan.unmatched.length === 1 ? "line" : "lines"} we couldn&apos;t match</summary>
              <ul style={{ ...muted, margin: 0, paddingLeft: 18 }}>
                {s.plan.unmatched.slice(0, 100).map((u, i) => <li key={i}>{[u.name, u.set, u.number].filter(Boolean).join(" · ")}{u.candidates > 1 ? ` — ${u.candidates} cards fit, so we didn't pick one` : ""}</li>)}
              </ul>
              {s.plan.unmatched.length > 100 ? <p style={muted}>And {n(s.plan.unmatched.length - 100)} more.</p> : null}
            </details>
          ) : null}
          {Object.keys(s.skipped).length > 0 ? (
            <ul data-testid="import-skipped" style={{ ...muted, margin: "14px 0 0", paddingLeft: 18 }}>
              {(Object.entries(s.skipped) as [SkipReason, number][]).map(([k, v]) => <li key={k}>{n(v)} left out: {SKIP_COPY[k]}</li>)}
            </ul>
          ) : null}
          {s.plan.printingUnknown > 0 ? <p style={muted}>{n(s.plan.printingUnknown)} {s.plan.printingUnknown === 1 ? "line names a printing" : "lines name a printing"} we don&apos;t list for that card; saved without one.</p> : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 18 }}>
            <button type="button" data-testid="import-save" disabled={chosen.length === 0} onClick={() => void save()} style={{ ...btn(true), opacity: chosen.length === 0 ? 0.5 : 1 }}>
              {chosen.length === 0 ? "Nothing to add" : `Add ${n(chosen.length)} ${chosen.length === 1 ? "card" : "cards"}`}
            </button>
            {again}
          </div>
          <p style={{ ...muted, fontSize: 11, marginTop: 10 }}>Counts are set to what your file says, so importing it again won&apos;t double anything. Cards that aren&apos;t in the file stay as they are.</p>
        </>
      ) : null}
    </div>
  )
}
