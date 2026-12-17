import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Inter_Tight } from "next/font/google";
import { GuideProvider } from "@/components/GuideProvider";
import { PageOffersProvider } from "@/components/PageOffers";
import { ReferralCapture } from "@/components/ReferralCapture";
import { RipProvider } from "@/components/RipProvider";
import { RouteTransition } from "@/components/RouteTransition";
import { ServiceWorker } from "@/components/ServiceWorker";
import { SiteChrome } from "@/components/SiteChrome";
import { ToastProvider } from "@/components/Toasts";
import { WalletProvider } from "@/components/WalletContext";
import { WalletDialogs } from "@/components/WalletDialogs";
import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { BUSY_STATUS_ID } from "@/lib/busyStatus";
import { DataProvider, RefreshWalletReads, SaveVisit } from "@/lib/data/DataProvider";
import { SITE_ORIGIN, sharePreview } from "@/lib/sharePreview";
import { headerHintScript } from "@/lib/walletHint";
import "./globals.css";

const sans = Inter_Tight({ subsets: ["latin"], variable: "--font-sans" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-serif" });

export const metadata: Metadata = {
  metadataBase: SITE_ORIGIN,
  title: PRODUCT_NAME,
  description: PRODUCT_LINE,
  ...sharePreview(PRODUCT_NAME, PRODUCT_LINE),
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#07090c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${serif.variable}`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body>
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed script with no input from outside, run before the first paint
          dangerouslySetInnerHTML={{
            __html: headerHintScript({
              demo: process.env.NEXT_PUBLIC_NETWORK !== "mainnet",
              dev: process.env.NODE_ENV !== "production",
            }),
          }}
        />
        <div id={BUSY_STATUS_ID} role="status" className="visually-hidden" />
        <DataProvider>
          <ToastProvider>
            <WalletProvider>
              <RefreshWalletReads />
              <SaveVisit />
              <PageOffersProvider>
                <GuideProvider>
                  <RipProvider>
                    <RouteTransition />
                    <ReferralCapture />
                    <ServiceWorker />
                    {children}
                    <SiteChrome />
                    <WalletDialogs />
                  </RipProvider>
                </GuideProvider>
              </PageOffersProvider>
            </WalletProvider>
          </ToastProvider>
        </DataProvider>
      </body>
    </html>
  );
}
