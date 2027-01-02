"use client"

import { useEffect, useState } from "react"
import { WALLET_READ_EVENT } from "@/components/wallet/WalletReadNote"

/** Goes up each time the page's WalletReadNote says more of the wallet has landed: put it in a fetch effect's deps. */
export function useWalletReadTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    window.addEventListener(WALLET_READ_EVENT, bump)
    return () => window.removeEventListener(WALLET_READ_EVENT, bump)
  }, [])
  return tick
}
