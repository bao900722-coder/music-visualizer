import { siteConfig } from "../../lib/site-config";
import { Cards, Closing, Faq, Section, inline } from "@/components/Layout";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

/** The three steps as one code-drawn figure, so each screen has a landing point for the eye. */
function StepsPipeline() {
  return (
    <figure className="viz-pipeline">
      <div className="viz-pipeline-flow">
        <span className="viz-pipe-node">Load your song<small>MP3 or WAV, full track or snippet</small></span>
        <span className="viz-pipe-arrow" aria-hidden="true">→</span>
        <span className="viz-pipe-node">Pick a style<small>the live preview reacts to your audio</small></span>
        <span className="viz-pipe-arrow" aria-hidden="true">→</span>
        <span className="viz-pipe-node">Export<small>an mp4 rendered on your device</small></span>
      </div>
      <figcaption>The audio is read locally and never uploaded, and the render shows a progress indicator while it runs.</figcaption>
    </figure>
  );
}

function DocTable({ table }: { table: NonNullable<Sectionish["table"]> }) {
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>{table.columns.map((col) => <th key={col} scope="col">{col}</th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri}>
              {row.cells.map((cell, ci) =>
                ci === 0 ? <th key={ci} scope="row">{cell}</th> : <td key={ci}>{inline(cell)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * /how-to-make-a-music-visualizer/: the guide's approved words rendered in the
 * site's own system — intro, the four routes as cards, the three steps as the
 * kit's step list, export settings and quality tips as cards, the FAQ, and the
 * closing back into the tool. Content only: no new look, tool or dependency.
 */
export default function GuidePage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const primary = ctas.find((c) => c.primary) ?? ctas[0];
  const secondary = ctas.find((c) => c !== primary && !c.primary);

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <div className="ss-doc ss-doc-guide">
          <PageIntro h1={content.h1} lede={inline(content.heroText ?? "")} />
          {sections.map((sec) => {
            if (sec.id === "steps" && sec.items?.length) {
              return (
                <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                  <StepsPipeline />
                  <ol className="ss-steps">
                    {sec.items.map((item, i) => (
                      <li key={i}>
                        <div>
                          <h3>{item.title}</h3>
                          <p>{inline(item.body)}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {sec.table ? <DocTable table={sec.table} /> : null}
                </Section>
              );
            }
            if (sec.items?.length) {
              return (
                <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                  <Cards>
                    {sec.items.map((item, i) => (
                      <article key={i} className="uc-card">
                        <div>
                          <h3>{item.title}</h3>
                          <p>{inline(item.body)}</p>
                        </div>
                      </article>
                    ))}
                  </Cards>
                  {sec.table ? <DocTable table={sec.table} /> : null}
                </Section>
              );
            }
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                {sec.table ? <DocTable table={sec.table} /> : null}
              </Section>
            );
          })}
          <Section id="related" title="Related page">
            <p>
              Once the steps are clear, see the styles move before you choose one: the{" "}
              <a href="/music-visualizer-styles/">music visualizer styles</a> page switches
              frequency bars, waveform and radial pulse live on one track above the tool itself.
            </p>
          </Section>
          {faq.length > 0 ? <Faq items={faq} /> : null}
        </div>
        <Closing
          title={t.closingLine}
          action={
            <>
              {primary ? <a className="ss-primary" href={primary.href}>{primary.label}</a> : null}
              {secondary ? <a className="ss-secondary" href={secondary.href}>{secondary.label}</a> : null}
            </>
          }
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
