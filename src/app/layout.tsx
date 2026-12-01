import type { Metadata } from "next";
import { AuthProvider } from "@/components/AuthProvider";
import { ImpersonationProvider } from "@/components/ImpersonationProvider";
import SiteAnalytics from "@/components/SiteAnalytics";
import VisitTracker from "@/components/VisitTracker";
import ConfirmHost from "@/components/ConfirmHost";
import "./globals.css";

const siteUrl = "https://www.heartandsoulhc.org";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  verification: {
    google: "wVGldzSX3AazX6w2I-Dq7HgyIDbt3DYzHYQeD8UucUM",
  },
  title: {
    default: "Heart and Soul Healthcare | Home Health Services in Georgia",
    template: "%s | Heart and Soul Healthcare",
  },
  description: "Heart and Soul Healthcare provides compassionate, professional home health care services throughout Georgia. Specializing in GAPP, NOW/COMP, ICWP, and EDWP waiver programs.",
  alternates: {
    canonical: siteUrl,
  },
  openGraph: {
    type: "website",
    siteName: "Heart and Soul Healthcare",
    title: "Heart and Soul Healthcare | Home Health Services in Georgia",
    description: "Compassionate home health care services throughout Georgia. Specializing in GAPP, NOW/COMP, ICWP, and EDWP waiver programs.",
    url: siteUrl,
    images: [{ url: "/images/logo-2026.webp", width: 900, height: 238, alt: "Heart and Soul Healthcare Logo" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Heart and Soul Healthcare | Home Health Care Services in Georgia",
    description: "Georgia home health care serving Atlanta and surrounding counties. GAPP, NOW/COMP, ICWP & EDWP Medicaid waiver programs.",
  },
};

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": ["Organization", "MedicalBusiness", "HomeHealthCareService"],
  name: "Heart and Soul Healthcare",
  url: siteUrl,
  logo: `${siteUrl}/images/logo-2026.webp`,
  telephone: "+16786440337",
  faxNumber: "+14702351891",
  email: "info@heartandsoulhc.org",
  address: {
    "@type": "PostalAddress",
    streetAddress: "1372 Peachtree St NE",
    addressLocality: "Atlanta",
    addressRegion: "GA",
    postalCode: "30309",
    addressCountry: "US",
  },
  areaServed: [
    { "@type": "State", name: "Georgia" },
    { "@type": "City", name: "Atlanta", containedInPlace: { "@type": "State", name: "Georgia" } },
    ...["Fulton", "DeKalb", "Cobb", "Clayton", "Henry", "Gwinnett", "Fayette", "Douglas", "Forsyth", "Rockdale", "Cherokee", "Paulding", "Bartow", "Newton", "Spalding", "Coweta", "Carroll", "Barrow", "Gilmer", "Pickens"].map(county => ({
      "@type": "AdministrativeArea", name: `${county} County, Georgia`,
    })),
  ],
  geo: {
    "@type": "GeoCoordinates",
    latitude: "33.7558",
    longitude: "-84.3880",
  },
  description: "Heart and Soul Healthcare provides compassionate, professional home health care services throughout Georgia, specializing in Medicaid waiver programs including GAPP, NOW/COMP, ICWP, and EDWP.",
  openingHoursSpecification: {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    opens: "09:00",
    closes: "17:00",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-US" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        {/* Google Analytics, scoped to public marketing pages only — it must
            never load on PHI routes (GA is not a HIPAA-covered service). */}
        <SiteAnalytics />
        {/* First-party "how they found us" trail for referrals. Public pages
            only, kept in the visitor's browser until they submit a referral. */}
        <VisitTracker />
        <ImpersonationProvider>
          <AuthProvider>{children}</AuthProvider>
        </ImpersonationProvider>
        {/* On-page confirmations (confirmAsync), in place of browser pop-ups. */}
        <ConfirmHost />
      </body>
    </html>
  );
}
