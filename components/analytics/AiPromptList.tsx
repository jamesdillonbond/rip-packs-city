"use client"

// components/analytics/AiPromptList.tsx
// The copyable prompts on /analytics/api (2026-12-27). Data: lib/analytics/ai-prompts.ts.
// A copy that fails says so and opens the text to select by hand; it never says "Copied".

import { useState } from "react"
import { AI_PROMPTS, type AiPrompt } from "@/lib/analytics/ai-prompts"
import { track } from "@/lib/telemetry/track"

function PromptCard({ p }: { p: AiPrompt }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  const [open, setOpen] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(p.prompt)
      setState("copied")
      track("ai-prompt-copied", { prompt: p.id })
      setTimeout(() => setState("idle"), 2_000)
    } catch {
      setState("failed")
      setOpen(true)
    }
  }

  return (
    <div data-testid={`ai-prompt-${p.id}`} className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <h3 className="text-sm font-semibold text-[color:var(--rpc-text-primary)]">{p.title}</h3>
      <p className="mt-1 text-sm text-[color:var(--rpc-text-secondary)]">
        {p.line} {p.chatOnly ? "Works in a regular chat." : "Runs on your computer."}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="rpc-btn-primary" onClick={copy} aria-label={`Copy the prompt: ${p.title}`}>
          {state === "copied" ? "Copied" : "Copy prompt"}
        </button>
        <button type="button" className="rpc-btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`${open ? "Hide" : "Read"} the prompt: ${p.title}`}>
          {open ? "Hide" : "Read it"}
        </button>
        <span role="status" className="text-xs text-[color:var(--rpc-text-muted)]">
          {state === "failed" ? "Couldn't copy it. Select the text below." : ""}
        </span>
      </div>
      {open && (
        <p className="mt-3 whitespace-pre-wrap rounded border border-[color:var(--rpc-border)] p-3 text-xs leading-relaxed text-[color:var(--rpc-text-secondary)]">{p.prompt}</p>
      )}
    </div>
  )
}

export default function AiPromptList() {
  return (
    <div className="space-y-3">
      {AI_PROMPTS.map((p) => <PromptCard key={p.id} p={p} />)}
    </div>
  )
}
