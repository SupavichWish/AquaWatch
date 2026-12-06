"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SITE_NAME } from "@/lib/config";
import { useAlerts } from "./alerts/AlertProvider";
import mark from "@/public/aquawatch-mark.png";
import wordmark from "@/public/aquawatch-wordmark.png";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/monitoring", label: "Monitoring" },
  { href: "/total-usage", label: "Total usage" },
  { href: "/alerts", label: "Alerts" },
  { href: "/live-ocr", label: "Live OCR" },
  { href: "/information", label: "Information" },
];

export default function Header() {
  const pathname = usePathname();
  const { open } = useAlerts();

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link href="/" className="brand" aria-label={`${SITE_NAME} home`}>
          <Image src={mark} alt="" className="brand__mark" priority />
          <Image src={wordmark} alt={`${SITE_NAME}: Sense. Learn. Alert.`} className="brand__wordmark" priority />
        </Link>
        <nav aria-label="Main">
          <ul className="nav">
            {LINKS.map(({ href, label }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <li key={href}>
                  <Link href={href} className="nav__link" aria-current={active ? "page" : undefined}>
                    {label}
                    {href === "/alerts" && open.length > 0 && (
                      <span className="nav__badge" aria-label={`${open.length} open`}>{open.length}</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
