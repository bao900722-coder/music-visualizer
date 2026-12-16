"use client";

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

type VendorWindow = typeof window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
};

/**
 * The owner's analytics tags (lib/site-config.json, key analyticsTags).
 * Renders nothing: one effect, on the production build only, bootstraps each
 * configured vendor as ordinary code and appends its loader script to
 * document.head. Every URL named here is one of the five vendor loaders
 * (GA4 / GTM on googletagmanager.com, clarity.ms, Cloudflare's beacon, the
 * Plausible src the config itself carries); worker.mjs's
 * withMeasurementHosts allows them in the CSP. lib/shipsite-events.ts sends
 * the site's own events through the gtag this sets up.
 */
export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags;
    if (!tags) return;
    const w = window as VendorWindow;
    const loader = (src: string) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      document.head.appendChild(el);
      return el;
    };
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag(...args: unknown[]) { w.dataLayer!.push(args); };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      loader(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      loader(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }
    if (tags.clarity) {
      w.clarity = w.clarity || function clarity(...args: unknown[]) {
        (w.clarity!.q = w.clarity!.q || []).push(args);
      };
      loader(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }
    if (tags.cloudflare) {
      loader("https://static.cloudflareinsights.com/beacon.min.js")
        .setAttribute("data-cf-beacon", JSON.stringify({ token: tags.cloudflare }));
    }
    if (tags.plausible?.src) {
      const el = loader(tags.plausible.src);
      if (tags.plausible.domain) el.setAttribute("data-domain", tags.plausible.domain);
    }
  }, []);
  return null;
}
