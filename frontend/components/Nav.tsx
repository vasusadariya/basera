"use client";
import { BedDouble, HandHeart, Map, MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const LINKS = [
  { href: "/", label: "Tonight", icon: Map },
  { href: "/report/", label: "Report", icon: MessageSquarePlus },
  { href: "/volunteer/", label: "Volunteer", icon: HandHeart },
  { href: "/shelter/", label: "Shelter desk", short: "Shelter", icon: BedDouble },
];

/** A shelter roof with a lamp lit inside: the brand mark. */
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M4 15.5 16 5l12 10.5" fill="none" stroke="#e6edf7" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 14v12.5h16V14" fill="none" stroke="#8c9bb5" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="16" cy="20" r="3.4" fill="#f2a541" />
      <circle cx="16" cy="20" r="6.5" fill="#f2a541" opacity="0.18" />
    </svg>
  );
}

function DelhiClock() {
  const [t, setT] = useState("");
  useEffect(() => {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    const tick = () => setT(fmt.format(new Date()));
    tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="clock" aria-label="Live, Delhi time">
      <i className="live-dot" />
      Live in Delhi <b className="num">{t}</b>
    </div>
  );
}

export default function Nav() {
  const path = usePathname() || "/";
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href.replace(/\/$/, "")));
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand" aria-label="Basera home">
            <BrandMark />
            <span className="brand-words">
              <span className="brand-hi" lang="hi">बसेरा</span>
              <span className="brand-en">Basera</span>
            </span>
          </Link>
          <nav className="topnav" aria-label="Main">
            {LINKS.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} aria-current={isActive(href) ? "page" : undefined}>
                <Icon size={17} strokeWidth={2} aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
          <DelhiClock />
        </div>
      </header>
      <nav className="tabbar" aria-label="Main">
        {LINKS.map(({ href, label, short, icon: Icon }) => (
          <Link key={href} href={href} aria-current={isActive(href) ? "page" : undefined}>
            <Icon size={21} strokeWidth={2} aria-hidden="true" />
            {short || label}
          </Link>
        ))}
      </nav>
    </>
  );
}
