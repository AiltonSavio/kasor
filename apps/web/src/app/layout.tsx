import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import Link from "next/link";
import { ConnectDialog } from "@/components/ConnectDialog";
import { DevnetStrip } from "@/components/DevnetStrip";
import { WalletProvider } from "@/components/WalletContext";
import "./globals.css";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = { title: "Card Margin" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1e1e1e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable}`}>
      <body>
        <WalletProvider>
          {children}
          <footer className="site-foot">
            <DevnetStrip />
            <Link href="/terms">Terms</Link>
          </footer>
          <ConnectDialog />
        </WalletProvider>
      </body>
    </html>
  );
}
