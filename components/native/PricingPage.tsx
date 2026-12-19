import { siteConfig } from "../../lib/site-config";
import type { ReactNode } from "react";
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
function planFields(body: string): { price: ReactNode; period?: string; terms?: string } {
  const text = body.trim();
  const match = /^(\$[\d.]+)( per month| once| per year)?(?:[,.;]\s*|\s+)/.exec(text);
  if (!match) {
    // Free: the body names its $0 in prose; the price stands alone.
    return { price: "$0", terms: text };
  }
  // An intro price ("$1 for your first month (then $7.99 a month)"): the big
  // price is what the buyer pays today, the regular price is struck beside it,
  // and the terms say what it becomes ("Then $7.99 a month.").
  const then = /\(then \$([\d.]+) (a month|a year)\)/.exec(text);
  const unit = then?.[2] === "a year" ? "a year" : "a month";
  let terms = text.slice(match[0].length).replace(/^,/, "").trimStart() || undefined;
  if (then) {
    terms = terms?.replace(/^for your first month \(then \$[\d.]+ a (?:month|year)\)\.?\s*/i, `Then $${then[1]} ${unit}. `);
  }
  return {
    price: then ? (<>{match[1]} <s>${then[1]}</s></>) : match[1],
    period: match[2]?.trim() ?? (then ? "for the first month" : undefined),
    terms,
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
            className="ss-primary ss-plan-buy"
            href={`/api/pay/checkout?plan=${tierId}`}
            data-shipsite-checkout
            data-product={tierId}
            data-shipsite-cta
            data-shipsite-moment="page"
            data-shipsite-offer={tierId}
            rel="nofollow"
          >
            {tierId === "release-pass" ? "Get the pass" : "Choose " + item.title}
          </a>
        ) : undefined
      }
    />
  );
}

/** Selling tier ids the Worker's checkout charges with: one per paid plan card.
 * Ids are the approved pricing contract's (read_plan("pricing.md") §3): the
 * yearly cards buy creator-annual / studio-annual, the pass buys release-pass. */
const TIER_IDS: Record<string, string> = {
  "Release Pass": "release-pass",
  "Creator": "creator",
  "Studio": "studio",
  "Creator yearly": "creator-annual",
  "Studio yearly": "studio-annual",
};

/**
 * /pricing/: four plan cards (Free, Release Pass, Creator recommended, Studio)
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
  const lastUpdated = sections
    .flatMap((section) => section.table?.rows ?? [])
    .map((row) => row.observedAt)
    .filter((date): date is string => typeof date === "string")
    .sort()
    .at(-1);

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
          <PageIntro h1={<span className="text-display">{content.h1}</span>} />
          {lastUpdated ? (
            <p className="ss-plan-terms">
              Last updated <time dateTime={lastUpdated}>{formatDate(lastUpdated)}</time>
            </p>
          ) : null}
          {sections.map((sec) => {
            if (sec.id === "plans") {
              return (
                <Section key={sec.id} id={sec.id} title={sec.title}>
                  <Plans periods={{ month: t.billingMonthly, year: t.billingYearly, label: t.billingPeriodLabel }}>
                    {card("Free")}
                    {card("Release Pass")}
                    {card("Creator", "month", true)}
                    {card("Studio", "month")}
                    {card("Creator yearly", "year", true)}
                    {card("Studio yearly", "year")}
                  </Plans>
                  <p className="ss-lede lead">{inline(content.heroText ?? "")}</p>
                  <p>{inline(sec.body)}</p>
                  <p className="ss-plan-terms">
                    Already subscribed?{" "}
                    <a href="/api/pay/portal" data-shipsite-billing-portal>
                      Manage or cancel your plan
                    </a>
                    , or{" "}
                    <a href="/api/pay/restore" data-shipsite-restore-purchase>
                      restore a purchase you made as a guest
                    </a>{" "}
                    — both sign in with the Google account you paid with. Follow the cancellation steps to end a subscription; your plan stays active until the end of the period you paid for.{" "}
                    If an export fails, tell us through the <a href="/contact/">contact form</a> within 14 days of the charge and we refund it in full — that is the{" "}
                    <a href="/refund/">refund policy</a>, and it covers every paid plan on this page.
                  </p>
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
                                <td key={ci} className={ci === 1 ? "ss-cell-hl" : undefined}>{inline(cell)}</td>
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
          action={
            cta ? (
              (() => {
                // A checkout link in the approved copy (/api/pay/checkout?plan=…)
                // keeps its funnel tags: the product is the plan in the href.
                const plan = new URL(cta.href, "https://x.invalid").searchParams.get("plan");
                return plan ? (
                  <a
                    className="ss-primary"
                    href={cta.href}
                    data-shipsite-checkout
                    data-product={plan}
                    data-shipsite-cta
                    data-shipsite-moment="page"
                    data-shipsite-offer={plan}
                    rel="nofollow"
                  >
                    {cta.label}
                  </a>
                ) : (
                  <a className="ss-primary" href={cta.href}>{cta.label}</a>
                );
              })()
            ) : undefined
          }
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
