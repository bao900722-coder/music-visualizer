import { siteConfig } from "../../lib/site-config";
import { Section, Points, inline } from "@/components/Layout";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";

type Content = NativeRouteProps["content"];
type Sectionish = NonNullable<Content["sections"]>[number];

function Paragraphs({ body }: { body: string }) {
  return (
    <>
      {body.split(/\n\n+/).map((para, i) => (
        <p key={i}>{inline(para)}</p>
      ))}
    </>
  );
}

/**
 * The legal pages' shared document: a quiet, readable column in the site's
 * dark system — intro, then each approved section in order, prose inside
 * the kit's Section rhythm. Sections whose facts scan better as points or
 * a table render those (the kit's Points list, the shared .ss-table), so a
 * scanning visitor has something to land on on every screen.
 */
export default function LegalDoc({
  content,
  current,
}: {
  content: Content;
  current: string;
}) {
  const sections = (content.sections ?? []) as Sectionish[];
  const lede = content.heroText ? inline(content.heroText) : null;
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <div className="ss-doc">
          <article>
          <PageIntro h1={content.h1} lede={lede} />
          {sections.map((sec) => (
            <Section key={sec.id} id={sec.id} title={sec.title}>
              {sec.body ? <Paragraphs body={sec.body} /> : null}
              {sec.items?.length ? (
                <Points items={sec.items.map((it) => ({ title: it.title, text: it.body }))} />
              ) : null}
              {sec.table ? (
                <div className="ss-scroll">
                  <table className="ss-table">
                    <caption>{sec.table.caption}</caption>
                    <thead>
                      <tr>
                        {sec.table.columns.map((col) => (
                          <th key={col} scope="col">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sec.table.rows.map((row, ri) => (
                        <tr key={ri}>
                          {row.cells.map((cell, ci) => (
                            <td key={ci}>{inline(cell)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Section>
          ))}
          </article>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
