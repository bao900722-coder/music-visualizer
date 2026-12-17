import { siteConfig } from "../../lib/site-config";
import { Closing, Faq, PlanCard, Plans, Section, inline } from "@/components/Layout";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import PriceView from "@/components/site/PriceView";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

const formatDate = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(date);
};

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];
type PlanItem = NonNullable<Sectionish["items"]>[number];

/**
 * The approved sentence per plan becomes the card's parts: the leading
 * "$9 per month." is the card's price and period; everything after it is
 * the card's terms. Every word of the body stays on the card, in order.
 */
function planFields(body: string): { price: string; period?: string; terms?: string } {
  const text = body.trim();
  const match = /^(\$[\d.]+)( per month| once| per year)?(?:[,.;]\s*|\s+)/.exec(text);
  if (!match) {
    // Free: the body names its $0 in prose; the price stands alone.
    return { price: "$0", terms: text };
  }
  return {
    price: match[1],
    period: match[2]?.trim(),
    terms: text.slice(match[0].length).replace(/^,/, "").trimStart() || undefined,
  };
}

function PlanFromItem({ item, billing, featured }: { item: PlanItem; billing?: "month" | "year"; featured?: boolean }) {
  const fields = planFields(item.body);
  const tierId = TIER_IDS[item.title];
  return (
    <PlanCard
      name={item.title}
      price={fields.price}
      period={fields.period}
      terms={fields.terms}
      featured={featured}
      billing={billing}
      action={
        tierId ? (
          <a
            className="ss-secondary ss-plan-buy"
            href={`/api/pay/checkout?plan=${tierId}`}
            data-shipsite-checkout
            data-product={tierId}
            rel="nofollow"
          >
            {tierId === "release_pass" ? "Get the pass" : "Choose " + item.title}
          </a>
        ) : undefined
      }
    />
  );
}

/** Selling tier ids the Worker's checkout charges with: one per paid plan card. */
const TIER_IDS: Record<string, string> = {
  "Release Pass": "release_pass",
  "Plus": "plus",
  "Pro": "pro",
  "Plus yearly": "plus_yearly",
  "Pro yearly": "pro_yearly",
};

/**
 * /pricing/: four plan cards (Free, Release Pass, Plus recommended, Pro)
 * under a monthly/yearly toggle, the comparison table, billing FAQ, and a
 * closing back to the free tool. The cards carry prices and limits; every
 * paid plan has its own checkout link (data-shipsite-checkout) for the
 * Worker's /api/pay/checkout route.
 */
export default function PricingPage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const cta = ctas.find((c) => c.primary) ?? ctas[0];
  const plansSec = sections.find((s) => s.id === "plans");
  const byTitle = (title: string) => (plansSec?.items ?? []).find((i) => i.title === title);

  const card = (title: string, billing?: "month" | "year", featured?: boolean) => {
    const item = byTitle(title);
    return item ? <PlanFromItem key={`${title}-${billing ?? "shared"}`} item={item} billing={billing} featured={featured} /> : null;
  };

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <PriceView />
        <div className="ss-doc ss-doc-pricing">
          <PageIntro h1={content.h1} lede={inline(content.heroText ?? "")} />
          {sections.map((sec) => {
            if (sec.id === "plans") {
              return (
                <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                  <Plans periods={{ month: t.billingMonthly, year: t.billingYearly, label: t.billingPeriodLabel }}>
                    {card("Free")}
                    {card("Release Pass")}
                    {card("Plus", "month", true)}
                    {card("Pro", "month")}
                    {card("Plus yearly", "year", true)}
                    {card("Pro yearly", "year")}
                  </Plans>
                </Section>
              );
            }
            if (sec.table) {
              return (
                <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                  <div className="ss-scroll">
                    <table className="ss-table ss-table-plans">
                      <caption>
                        {sec.table.caption}
                        {sec.table.lastCheckedAt ? (
                          <>
                            {" — checked "}
                            <time dateTime={sec.table.lastCheckedAt}>{formatDate(sec.table.lastCheckedAt)}</time>
                          </>
                        ) : null}
                      </caption>
                      <thead>
                        <tr>
                          {sec.table.columns.map((col, ci) => (
                            <th key={ci} scope="col" className={ci === 0 ? "ss-th-label" : undefined}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.table.rows.map((row, ri) => (
                          <tr key={ri}>
                            {row.cells.map((cell, ci) =>
                              ci === 0 ? (
                                <th key={ci} scope="row">{cell}</th>
                              ) : (
                                <td key={ci} className={ci === 2 ? "ss-cell-hl" : undefined}>{inline(cell)}</td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Section>
              );
            }
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                {faq.length > 0 ? <Faq items={faq} /> : null}
              </Section>
            );
          })}
        </div>
        <Closing
          title={t.pricingClosing}
          action={cta ? <a className="ss-primary" href={cta.href}>{cta.label}</a> : undefined}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
