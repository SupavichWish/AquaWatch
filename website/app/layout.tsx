import type { Metadata } from "next";
import "@fontsource/ibm-plex-sans-thai/400.css";
import "@fontsource/ibm-plex-sans-thai/500.css";
import "@fontsource/ibm-plex-sans-thai/600.css";
import "./globals.css";
import Image from "next/image";
import Header from "@/components/Header";
import AlertBanner from "@/components/alerts/AlertBanner";
import AlertProvider from "@/components/alerts/AlertProvider";
import vitamilk from "@/public/vitamilk.png";
import { SITE_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: "Water usage monitoring with anomalies flagged by an Isolation Forest model.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AlertProvider>
          <Header />
          <AlertBanner />
          <main>{children}</main>
        </AlertProvider>
        <footer className="site-footer">
          <div className="container site-footer__inner">
            <span>© {new Date().getFullYear()} {SITE_NAME}</span>
            <span className="sponsor">
              Supported by
              <Image src={vitamilk} alt="Vitamilk" className="sponsor__logo" />
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
