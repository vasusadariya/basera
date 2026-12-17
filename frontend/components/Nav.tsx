"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Coordinator" },
  { href: "/report/", label: "Report" },
  { href: "/volunteer/", label: "Volunteer" },
  { href: "/shelter/", label: "Shelter" },
];

export default function Nav() {
  const path = usePathname() || "/";
  return (
    <header className="nav">
      <Link href="/" className="brand">
        <span className="brand-mark">🔥</span> Basera
        <span className="brand-sub">night-shelter dispatch</span>
      </Link>
      <nav>
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href.replace(/\/$/, ""));
          return (
            <Link key={l.href} href={l.href} className={active ? "active" : ""}>
              {l.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
