import { Header, Footer, Brand } from "@/components/Layout";
import { siteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import type { ReactNode } from "react";

type NavLink = { label: string; href: string };

type ChromeConfig = {
  nav?: NavLink[];
  brandName?: string;
  brandLogo?: string;
  footerGroups?: { title: string; links: NavLink[] }[];
  footerNote?: string;
};

/**
 * The site's chrome: the skip link, the header row and the footer columns.
 * Every word it writes comes from lib/ui-strings.ts; every route it links
 * comes from lib/site-config.json (nav, footerGroups, footerNote).
 */
export function SiteHeader({ current }: { current?: string }) {
  const cfg = siteConfig as unknown as ChromeConfig;
  const t = uiStringsFor(cfg.brandName ? "en" : "en");
  const nav = (cfg.nav ?? []).filter((l) => l.href !== "/");
  const brand = (
    <Brand
      name={cfg.brandName ?? "Music Visualizer"}
      logo={<img src={cfg.brandLogo ?? "/brand/logo.svg"} alt="" width={26} height={26} />}
      href="/"
    />
  );
  return (
    <>
      <a className="ss-skip" href="#main">{t.skipToContent}</a>
      <Header
        brand={brand}
        links={nav.map((l) => (
          <a key={l.href} href={l.href} aria-current={current && l.href === current ? "page" : undefined}>
            {l.label}
          </a>
        ))}
        actions={<a className="ss-header-cta" href="/#make-your-video">{t.headerCta}</a>}
        menuLabel={t.menu}
      />
    </>
  );
}

export function SiteFooter() {
  const cfg = siteConfig as unknown as ChromeConfig;
  const groups = cfg.footerGroups ?? [];
  return (
    <Footer smallprint={
      <div className="ss-smallprint">
        <span>{cfg.footerNote}</span>
      </div>
    }>
      {groups.map((g) => (
        <div key={g.title}>
          <h3>{g.title}</h3>
          <ul>
            {g.links.map((l) => (
              <li key={l.href}><a href={l.href}>{l.label}</a></li>
            ))}
          </ul>
        </div>
      ))}
    </Footer>
  );
}

/** One inner page's headline row, before its body: h1 + lede, on the content column. */
export function PageIntro({ h1, lede, children }: { h1: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ss-pageintro">
      <h1>{h1}</h1>
      {lede ? <p className="ss-lede">{lede}</p> : null}
      {children}
    </div>
  );
}
