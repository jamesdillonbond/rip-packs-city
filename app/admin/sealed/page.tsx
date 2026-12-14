import SealedBoardClient from "./SealedBoardClient"

// Server wrapper. The interactive body lives in SealedBoardClient.tsx (the admin pattern; see
// app/admin/fmv-health/page.tsx). Reads no search params, so no Suspense boundary is required.
export default function SealedBoardPage() {
  return <SealedBoardClient />
}
