import { siteConfig } from "../../lib/site-config";
import { Cards, Closing, Faq, HeroTool, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import VisualizerStudio from "./VisualizerStudio";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

/**
 * /audio-spectrum-visualizer/: the approved words rendered in the site's own
 * system, in the same family as the guide and the home — the tool itself on
 * the first screen, already set to the spectrum-bars style (VisualizerStudio's
 * own default), then the copy as Sections, the FAQ, and the closing back into
 * the tool. Content only: no new look, tool, dependency, sign-in or price.
 */
export default function SpectrumPage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const primary = ctas.find((c) => c.primary) ?? ctas[0];
  const secondary = ctas.find((c) => c !== primary && !c.primary);
  const closing = sections.find((sec) => sec.id === "closing");
  const body = sections.filter((sec) => sec.id !== "closing");

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool id="visualizer" title={content.h1} intro={content.heroText ?? ""}>
          <VisualizerStudio ui={t} lang="en" payLive={siteConfig.publicSalesAllowed === true} />
        </HeroTool>
        {body.map((sec) => {
          if (sec.id === "steps" && sec.items?.length) {
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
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
              </Section>
            );
          }
          // The "visualizer" copy describes the tool in the hero above it, so
          // its anchor stays on the tool; the section reads under its own id.
          return (
            <Section key={sec.id} id={sec.id === "visualizer" ? "about-the-tool" : sec.id} title={sec.title} lead={sec.body}>
              {sec.table ? (
                <div className="ss-scroll">
                  <table className="ss-table">
                    {sec.table.caption ? <caption>{sec.table.caption}</caption> : null}
                    <thead>
                      <tr>{sec.table.columns.map((col) => <th key={col} scope="col">{col}</th>)}</tr>
                    </thead>
                    <tbody>
                      {sec.table.rows.map((row, ri) => (
                        <tr key={ri}>
                          {row.cells.map((cell, ci) =>
                            ci === 0 ? <th key={ci} scope="row">{cell}</th> : <td key={ci}>{inline(cell)}</td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Section>
          );
        })}
        <Section id="related" title="Related tool">
          <p>
            The same engine is also preset for the conversion job — audio in, a finished video
            out: the <a href="/mp3-to-mp4-visualizer/">MP3 to MP4 Visualizer</a> opens it with
            the export already set to MP4. To compare the drawing styles themselves — frequency
            bars, waveform and radial pulse, switched live on one track — the{" "}
            <a href="/music-visualizer-styles/">music visualizer styles</a> page puts all three
            side by side above the same tool.
          </p>
        </Section>
        {faq.length > 0 ? (
          <Section id="faq">
            <Faq items={faq} />
          </Section>
        ) : null}
        {closing ? (
          <Closing
            title={closing.title}
            line={closing.body ?? ""}
            action={
              <>
                {primary ? <a className="ss-primary" href={primary.href}>{primary.label}</a> : null}
                {secondary ? <a className="ss-secondary" href={secondary.href}>{secondary.label}</a> : null}
              </>
            }
          />
        ) : null}
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
