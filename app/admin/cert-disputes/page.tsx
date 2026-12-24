import CertDisputesClient from "./CertDisputesClient"

// Server wrapper; the body lives in CertDisputesClient.tsx (the admin pattern, see app/admin/sealed/page.tsx).
export default function CertDisputesPage() {
  return <CertDisputesClient />
}
