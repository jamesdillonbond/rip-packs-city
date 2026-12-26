"use client"

// components/ui/ClampOnPhone.tsx
// 2026-12-25 (phone design pass, third round). A board's intro paragraph ran 160–225px on a
// phone before its first figure (measured at 390px on the live site: autographs 203, the RPC
// Index 195, Trade In or Sell 158). On a phone this shows the FIRST paragraph's first three
// lines and a "More" button; a desktop shows everything and no button. The rules are in
// app/rpc-tokens.css (.rpc-clamp): the text stays in the DOM, so a crawler and a screen reader
// read all of it.
//
// ⛔ Wrap DESCRIPTION only. A caution or a disclosure ("check the Top Shot app before you
// commit", "these are past results, not odds", what a board excludes) stays outside it, so it
// is never behind a button. That is why the trade-in boards and the deals board do not use
// this: their caution is part of the same paragraph.
//
//   <ClampOnPhone>
//     <p>…what the board is…</p>
//   </ClampOnPhone>
//   <p>…the caution…</p>

import { useState, type ReactNode } from "react"

export default function ClampOnPhone({ children, testId = "clamp-on-phone" }: { children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rpc-clamp" data-open={open ? "true" : "false"} data-testid={testId}>
      {children}
      <button
        type="button"
        className="rpc-clamp-toggle"
        data-testid={`${testId}-toggle`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <>Less &#9652;</> : <>More &#9662;</>}
      </button>
    </div>
  )
}
