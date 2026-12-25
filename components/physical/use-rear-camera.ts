"use client"

// The phone's back camera for the card scanner (one card or a stack). A permission prompt answered after the reader has
// left is let go at once: the cleanup has already run by then and nothing else would ever stop it.

import { useCallback, useEffect, useRef, useState } from "react"

export type CameraState = "off" | "starting" | "on" | "denied"

export function useRearCamera() {
  const [camera, setCamera] = useState<CameraState>("off")
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCamera((c) => (c === "denied" ? c : "off"))
  }, [])
  const startCamera = useCallback(async () => {
    setCamera("starting")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } }, audio: false })
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
      setCamera("on")
    } catch {
      if (mountedRef.current) setCamera("denied")
    }
  }, [])
  return { camera, videoRef, mountedRef, startCamera, stopCamera }
}
