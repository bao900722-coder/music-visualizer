import { siteConfig } from "../../lib/site-config";
import { HeroTool, Section, Points, Faq, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { splitLead } from "@/lib/splitLead";
import VisualizerStudio from "./VisualizerStudio";
import type { NativeRouteProps } from "./registry";

const formatDate = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(date);
};

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];
type Tableish = NonNullable<Sectionish["table"]>;

/**
 * A content table as the page renders it: the caption carries its one check
 * date and the rows' shared external source once; on a phone every row
 * restacks into a labelled card (`.ss-table-stack`, the plan's mobile
 * presentation for this table) instead of scrolling sideways.
 */
function TableBlock({ table, checkedLabel, sourceLabel }: {
  table: Tableish;
  checkedLabel: string;
  sourceLabel: string;
}) {
  const source = table.rows.find((row) => row.sourceUrl)?.sourceUrl;
  return (
    <div className="ss-scroll">
      <table className="ss-table ss-table-stack">
        <caption>
          {table.caption}
          {table.lastCheckedAt ? (
            <>
              {" "}— {checkedLabel}{" "}
              <time dateTime={table.lastCheckedAt}>{formatDate(table.lastCheckedAt)}</time>
            </>
          ) : null}
          {source ? (
            <>
              {" "}· <a href={source}>{sourceLabel}</a>
            </>
          ) : null}
        </caption>
        <thead>
          <tr>
            {table.columns.map((col) => (
              <th key={col} scope="col">{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri}>
              {row.cells.map((cell, ci) => (
                <td key={ci} data-label={table.columns[ci]}>{inline(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function HomePage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const ctas = content.ctas ?? [];
  const cta = ctas.find((c) => c.primary) ?? ctas[0];
  const sections = content.sections ?? [];
  const faqEntries = content.faq ?? [];
  // The FAQ lives in the page's last section, which may also carry a table —
  // both give the closing text run something to land on.
  const faqSectionId = sections.length ? sections[sections.length - 1].id : "";

  const isBodyOnly = (sec: Sectionish) => !sec.items?.length && !sec.steps?.length && !sec.table;

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText ?? ""}>
          {/* Free-first launch: no page links into /api/pay, so the tool's
              offer cards wait on the owner's payment keys. */}
          <VisualizerStudio ui={t} lang="en" payLive={siteConfig.publicSalesAllowed === true} />
        </HeroTool>

        {sections.map((sec) => {
          if (sec.id === faqSectionId && faqEntries.length > 0) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                {sec.table ? (
                  <TableBlock table={sec.table} checkedLabel={t.tableChecked} sourceLabel={t.tableSource} />
                ) : null}
                <Faq items={faqEntries} />
              </Section>
            );
          }
          if (sec.steps?.length) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                <ol className="ss-steps">
                  {sec.steps.map((step, i) => {
                    const { lead, detail } = splitLead(step.body);
                    return (
                      <li key={i}>
                        <span className="ss-step-num" aria-hidden="true">{i + 1}</span>
                        <div>
                          <h3>{step.title}</h3>
                          <p>{inline(lead)}</p>
                          {detail ? <p className="ss-step-detail">{inline(detail)}</p> : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </Section>
            );
          }
          if (sec.table) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                <TableBlock table={sec.table} checkedLabel={t.tableChecked} sourceLabel={t.tableSource} />
              </Section>
            );
          }
          if (sec.items?.length) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                <Points items={sec.items.map((item) => ({ title: item.title, text: item.body }))} />
              </Section>
            );
          }
          if (isBodyOnly(sec)) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} band>
                <p>{inline(sec.body)}</p>
              </Section>
            );
          }
          return null;
        })}

        <Closing
          title={t.closingLine}
          action={<a className="ss-primary" href="#tool">{cta?.label ?? t.headerCta}</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
