import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Inter_Tight } from "next/font/google";
import Link from "next/link";
import { AccountDialog } from "@/components/AccountDialog";
import { ConnectDialog } from "@/components/ConnectDialog";
import { DevnetStrip } from "@/components/DevnetStrip";
import { GuideLink } from "@/components/GuideLink";
import { GuideProvider } from "@/components/GuideProvider";
import { TabBar } from "@/components/Navigation";
import { ReferralCapture } from "@/components/ReferralCapture";
import { RipProvider } from "@/components/RipProvider";
import { RouteTransition } from "@/components/RouteTransition";
import { ServiceWorker } from "@/components/ServiceWorker";
import { ToastProvider } from "@/components/Toasts";
import { WalletProvider } from "@/components/WalletContext";
import { PRODUCT_NAME } from "@/lib/brand";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { termsAvailable } from "@/lib/termsText";
import { headerHintScript } from "@/lib/walletHint";
import "./globals.css";

const sans = Inter_Tight({ subsets: ["latin"], variable: "--font-sans" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-serif" });

export const metadata: Metadata = { title: PRODUCT_NAME };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#07090c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script marks the root before React starts (see `headerHintScript`), so the root's attributes differ from the server's.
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
        <ToastProvider>
          <WalletProvider>
            <GuideProvider>
              <RipProvider>
                <RouteTransition />
                <ReferralCapture />
                <ServiceWorker />
                {children}
                <footer className="site-foot">
                  <DevnetStrip />
                  <GuideLink />
                  {termsAvailable(TERMS_AVAILABLE_NOW) ? (
                    <>
                      {" · "}
                      <Link href="/terms">Terms</Link>
                    </>
                  ) : null}
                </footer>
                <TabBar />
                <ConnectDialog />
                <AccountDialog />
              </RipProvider>
            </GuideProvider>
          </WalletProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
