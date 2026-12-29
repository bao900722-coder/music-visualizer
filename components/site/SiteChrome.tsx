"use client";

import { Header, Footer, Brand } from "@/components/Layout";
import { AccountArea } from "@/components/AccountArea";
import { siteConfig, normalizeRoutePath, type SiteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * The site's chrome: the skip link, the header row and the footer columns.
 * Every word it writes comes from lib/ui-strings.ts; every route it links
 * comes from lib/site-config.json (nav, footerGroups, footerNote).
 */
export function SiteHeader({ config = siteConfig, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const t = uiStringsFor("en");
  const here = normalizeRoutePath(currentPath ?? pathname ?? "/");
  const planName = (planId: string) =>
    planId === "free" ? "Free" : planId === "release-pass" || planId === "release_pass" ? "Release Pass"
      : planId === "creator-annual" ? "Creator annual" : planId === "studio-annual" ? "Studio annual"
      : planId.charAt(0).toUpperCase() + planId.slice(1);
  return (
    <>
      <a className="ss-skip" href="#main">{t.skipToContent}</a>
      <Header
        brand={
          <Brand
            name={config.brandName}
            logo={config.brandLogo ? <img className="brand-logo" src={config.brandLogo} alt="" width={26} height={26} /> : null}
            href="/"
          />
        }
        links={config.nav.slice(1, 3).map((l) => (
          <a key={l.href} href={l.href} aria-current={normalizeRoutePath(l.href) === here ? "page" : undefined}>
            {l.label}
          </a>
        ))}
        group={{
          label: t.menu,
          links: config.nav.slice(3, 5).map((l) => (
            <a key={l.href} href={l.href} aria-current={normalizeRoutePath(l.href) === here ? "page" : undefined}>
              {l.label}
            </a>
          )),
        }}
        actions={<><a className="ss-header-cta" href="/#tool">{t.headerCta}</a><AccountArea planName={planName} /></>}
        menuLabel={t.menu}
      />
    </>
  );
}

export function SiteFooter({ config = siteConfig }: { config: SiteConfig }) {
  return (
    <Footer smallprint={
      <div className="ss-smallprint">
        <span>{config.footerNote}</span>
      </div>
    }>
      {config.footerGroups?.map((g) => (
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
