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
 * "$4.99 once." is the card's price and period; everything after it is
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

/** The period chip beside the card's price, when the body states one the
 * leading regex does not capture ("$3.50 for your first month", "$70 yearly"). */
function cardPeriod(item: PlanItem, fields: ReturnType<typeof planFields>): string | undefined {
  if (fields.period) return fields.period;
  if (fields.price === "$0") return undefined;
  if (/\$[\d.]+ yearly/.test(item.body)) return "per year";
  if (/first month/.test(item.body)) return "first month";
  if (/per month/.test(item.body)) return "per month";
  if (/\bonce\b/.test(item.body)) return "once";
  return undefined;
}

/** Funnel tags per card: the offer the contract attaches to that way in. */
function offerTag(tierId: string, billing?: "month" | "year"): string {
  if (tierId === "single-release") return "single_release";
  return billing === "year" ? "annual_billing" : "intro";
}

function PlanFromItem({
  item,
  tierId,
  billing,
  featured,
}: {
  item: PlanItem;
  tierId?: string;
  billing?: "month" | "year";
  featured?: boolean;
}) {
  const fields = planFields(item.body);
  const offer = tierId ? offerTag(tierId, billing) : undefined;
  return (
    <PlanCard
      name={item.title}
      price={fields.price}
      period={cardPeriod(item, fields)}
      terms={fields.terms}
      featured={featured}
      billing={billing}
      action={
        tierId && offer ? (
          <a
            className="ss-primary ss-plan-buy"
            href={`/api/pay/checkout?plan=${tierId}&offer=${offer}`}
            data-shipsite-checkout
            data-product={tierId}
            data-shipsite-cta
            data-shipsite-moment="page"
            data-shipsite-offer={offer}
            data-offer={offer}
            rel="nofollow"
          >
            {tierId === "single-release"
              ? "Get the pass"
              : billing === "year"
                ? `Choose ${item.title} yearly`
                : `Choose ${item.title}`}
          </a>
        ) : undefined
      }
    />
  );
}

/**
 * /pricing/: six plan cards (Free, Single Release, Pro recommended, Studio,
 * and their yearly editions) under a monthly/yearly toggle, the comparison
 * table, billing FAQ, and a closing back to the free tool. Every paid plan
 * has its own checkout link (data-shipsite-checkout) for the Worker's
 * /api/pay/checkout route; card prices are the contract's frozen prices.
 */
export default function PricingPage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const cta = ctas.find((c) => c.primary) ?? ctas[0];
  const plansSec = sections.find((s) => s.id === "plans");
  const plansItems = plansSec?.items ?? [];
  const lastId = sections.at(-1)?.id;
  const lastUpdated = sections
    .flatMap((section) => section.table?.rows ?? [])
    .map((row) => row.observedAt)
    .filter((date): date is string => typeof date === "string")
    .sort()
    .at(-1);

  /** Body-anchored lookup: the monthly and yearly editions of a plan share a
   * title, so the card set is picked by how each approved sentence starts. */
  const findPlan = (title: string, edition: "free" | "once" | "intro" | "monthly" | "yearly"): PlanItem | undefined => {
    const anchored: Record<string, RegExp> = {
      free: /^\$0\b/,
      once: /^\$[\d.]+ once\b/,
      intro: /first month/,
      monthly: /^\$[\d.]+\/month/,
      yearly: /^\$[\d.]+ yearly/,
    };
    return plansItems.find((i) => i.title === title && anchored[edition].test(i.body));
  };

  const card = (
    item: PlanItem | undefined,
    tierId?: string,
    billing?: "month" | "year",
    featured?: boolean,
  ) =>
    item ? (
      <PlanFromItem
        key={`${item.title}-${billing ?? item.body.slice(0, 12)}`}
        item={item}
        tierId={tierId}
        billing={billing}
        featured={featured}
      />
    ) : null;

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <PriceView />
        <div className="ss-doc ss-doc-pricing">
          <PageIntro h1={content.h1} />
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
                    {card(findPlan("Free", "free"))}
                    {card(findPlan("Single Release", "once"), "single-release")}
                    {card(findPlan("Pro", "intro"), "pro", "month", true)}
                    {card(findPlan("Studio", "monthly"), "studio", "month")}
                    {card(findPlan("Pro", "yearly"), "pro-annual", "year", true)}
                    {card(findPlan("Studio", "yearly"), "studio-annual", "year")}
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
                {faq.length > 0 && (sec.id === "faq" || sec.id === lastId) ? <Faq items={faq} /> : null}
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
