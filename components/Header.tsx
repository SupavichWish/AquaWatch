"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SITE_NAME } from "@/lib/config";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/monitoring", label: "Monitoring" },
  { href: "/information", label: "Information" },
];

export default function Header() {
  const pathname = usePathname();

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link href="/" className="wordmark">
          <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden="true">
            <path d="M16 3c5.5 7.2 9 12.4 9 16.6A9 9 0 0 1 7 19.6C7 15.4 10.5 10.2 16 3z" fill="currentColor" />
          </svg>
          {SITE_NAME}
        </Link>
        <nav aria-label="Main">
          <ul className="nav">
            {LINKS.map(({ href, label }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <li key={href}>
                  <Link href={href} className="nav__link" aria-current={active ? "page" : undefined}>
                    {label}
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
