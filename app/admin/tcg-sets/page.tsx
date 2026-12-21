import TcgSetsClient from "./TcgSetsClient"

// Server wrapper (the admin pattern; see app/admin/sealed/page.tsx).
export default function TcgSetsPage() {
  return <TcgSetsClient />
}
