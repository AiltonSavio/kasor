import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import Link from "next/link";
import { AccountDialog } from "@/components/AccountDialog";
import { ConnectDialog } from "@/components/ConnectDialog";
import { DevnetStrip } from "@/components/DevnetStrip";
import { GuideLink } from "@/components/GuideLink";
import { GuideProvider } from "@/components/GuideProvider";
import { WalletProvider } from "@/components/WalletContext";
import "./globals.css";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = { title: "Card Margin" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1e1e1e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable}`} data-scroll-behavior="smooth">
      <body>
        <WalletProvider>
          <GuideProvider>
            {children}
            <footer className="site-foot">
              <DevnetStrip />
              <GuideLink className="link" />
              {" · "}
              <Link href="/terms">Terms</Link>
            </footer>
            <ConnectDialog />
            <AccountDialog />
          </GuideProvider>
        </WalletProvider>
      </body>
    </html>
  );
}
