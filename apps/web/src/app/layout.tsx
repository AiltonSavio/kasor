import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import Link from "next/link";
import { AccountDialog } from "@/components/AccountDialog";
import { ConnectDialog } from "@/components/ConnectDialog";
import { DevnetStrip } from "@/components/DevnetStrip";
import { GuideLink } from "@/components/GuideLink";
import { GuideProvider } from "@/components/GuideProvider";
import { RipProvider } from "@/components/RipProvider";
import { WalletProvider } from "@/components/WalletContext";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { termsAvailable } from "@/lib/termsText";
import "./globals.css";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = { title: "Card Margin" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0d0d0f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable}`} data-scroll-behavior="smooth">
      <body>
        <WalletProvider>
          <GuideProvider>
            <RipProvider>
              {children}
              <footer className="site-foot">
                <DevnetStrip />
                <GuideLink className="link" />
                {termsAvailable(TERMS_AVAILABLE_NOW) ? (
                  <>
                    {" · "}
                    <Link href="/terms">Terms</Link>
                  </>
                ) : null}
              </footer>
              <ConnectDialog />
              <AccountDialog />
            </RipProvider>
          </GuideProvider>
        </WalletProvider>
      </body>
    </html>
  );
}
