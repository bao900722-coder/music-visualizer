import { siteConfig } from "../../lib/site-config";
import type { ReactNode } from "react";
import { HeroTool, Section, Points, Cards, Faq, Closing, inline } from "@/components/Layout";

/**
 * "What a music visualizer is" helper figure: the pipeline the section
 * describes, drawn in code (boxes and arrows, real text) so the long
 * explanation has something concrete to land on at every screen.
 */
function WhatIsPipeline() {
  return (
    <figure className="viz-pipeline">
      <div className="viz-pipeline-flow">
        <span className="viz-pipe-node">
          Your track
          <small>MP3 · WAV</small>
        </span>
        <span className="viz-pipe-arrow" aria-hidden="true">
          →
        </span>
        <span className="viz-pipe-node">
          Analysis
          <small>beat and frequency bands</small>
        </span>
        <span className="viz-pipe-arrow" aria-hidden="true">
          →
        </span>
        <span className="viz-pipe-node">
          Frames
          <small>audio-reactive, one per style</small>
        </span>
        <span className="viz-pipe-arrow" aria-hidden="true">
          →
        </span>
        <span className="viz-pipe-node">
          Export
          <small>a video file to download</small>
        </span>
      </div>
      <figcaption>
        Every render follows the same path: the song is analysed, the chosen style drives the frames, and the result is a video you can download.
      </figcaption>
    </figure>
  );
}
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

/** Miniature spectrum sketches for the style families, drawn in code (no stock art). */
const MINI: ReactNode[] = [
  <svg key="bars" viewBox="0 0 64 28" width="64" height="28" aria-hidden="true">
    <rect x="2" y="14" width="5" height="12" rx="1" fill="currentColor" opacity="0.8" />
    <rect x="10" y="8" width="5" height="18" rx="1" fill="currentColor" />
    <rect x="18" y="3" width="5" height="23" rx="1" fill="currentColor" />
    <rect x="26" y="10" width="5" height="16" rx="1" fill="currentColor" opacity="0.85" />
    <rect x="34" y="6" width="5" height="20" rx="1" fill="currentColor" />
    <rect x="42" y="13" width="5" height="13" rx="1" fill="currentColor" opacity="0.8" />
    <rect x="50" y="4" width="5" height="22" rx="1" fill="currentColor" />
    <rect x="58" y="11" width="4" height="15" rx="1" fill="currentColor" opacity="0.75" />
  </svg>,
  <svg key="wave" viewBox="0 0 64 28" width="64" height="28" aria-hidden="true">
    <path d="M2 14 C 8 5, 14 23, 20 14 S 32 5, 38 14 S 50 23, 56 14 S 60 9, 62 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>,
  <svg key="graphic" viewBox="0 0 64 28" width="64" height="28" aria-hidden="true">
    <rect x="2" y="2" width="12" height="24" rx="1" fill="currentColor" />
    <rect x="18" y="2" width="6" height="24" rx="1" fill="currentColor" opacity="0.55" />
    <rect x="28" y="2" width="16" height="24" rx="1" fill="currentColor" />
    <rect x="48" y="2" width="5" height="24" rx="1" fill="currentColor" opacity="0.55" />
    <rect x="57" y="2" width="5" height="24" rx="1" fill="currentColor" />
  </svg>,
];

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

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
                <Cards>
                  {sec.items?.map((item, i) => (
                    <article key={i} className="mini-tile">
                      <span className="mini-tile-sketch" aria-hidden="true">{MINI[i % MINI.length]}</span>
                      <h3>{item.title}</h3>
                      <p>{inline(item.body)}</p>
                    </article>
                  ))}
                </Cards>
                <div className="ss-scroll">
                  <table className="ss-table">
                    <caption>
                      {sec.table.caption}
                      {sec.table.lastCheckedAt ? (
                        <>
                          {" "}— checked{" "}
                          <time dateTime={sec.table.lastCheckedAt}>{formatDate(sec.table.lastCheckedAt)}</time>
                        </>
                      ) : null}
                    </caption>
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
                {sec.id === "styles-preview" ? (
                  <p>
                    New to visualizers? The guide walks the whole flow:{" "}
                    <a href="/how-to-make-a-music-visualizer/">How to make a music visualizer</a>.
                  </p>
                ) : null}
              </Section>
            );
          }
          if (sec.items?.length) {
            const image = sec.image;
            const asPoints = sec.items.length <= 2;
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                {sec.id === "what-is" && sec.directAnswer ? (
                  <div className="viz-answer">
                    <h3>What is a music visualizer?</h3>
                    <p>{sec.directAnswer}</p>
                  </div>
                ) : null}
                {sec.id === "what-is" && sec.workedExample ? (
                  <figure className="viz-beatmap">
                    <svg
                      viewBox="0 0 320 104"
                      width="320"
                      height="104"
                      role="img"
                      aria-label="One beat of a 120 BPM track drawn as bars: the low-frequency bar peaks at each 0.5-second hit and decays until the next."
                    >
                      <g fill="var(--accent)">
                        <rect x="14" y="30" width="52" height="58" rx="4" />
                        <rect x="94" y="55" width="52" height="33" rx="4" opacity="0.6" />
                        <rect x="174" y="74" width="52" height="14" rx="4" opacity="0.4" />
                        <rect x="254" y="82" width="52" height="6" rx="4" opacity="0.25" />
                      </g>
                      <line x1="8" y1="88" x2="312" y2="88" stroke="var(--line)" strokeWidth="1" />
                      <g fill="var(--muted)" fontSize="12">
                        <text x="40" y="101" textAnchor="middle">0.0 s</text>
                        <text x="120" y="101" textAnchor="middle">0.5 s</text>
                        <text x="200" y="101" textAnchor="middle">1.0 s</text>
                        <text x="280" y="101" textAnchor="middle">1.5 s</text>
                      </g>
                    </svg>
                    <figcaption>
                      <strong>Worked example — a 120 BPM track.</strong> {sec.workedExample}
                    </figcaption>
                  </figure>
                ) : null}
                {sec.id === "what-is" ? <WhatIsPipeline /> : null}
                {asPoints ? (
                  <Points items={sec.items.map((item) => ({ title: item.title, text: item.body }))} />
                ) : (
                  <Cards>
                    {sec.items.map((item, i) => {
                      const wide = i === 0 && image;
                      return (
                        <article key={i} className={wide ? "uc-card wide" : "uc-card"}>
                          {wide && image ? (
                            <figure className="uc-figure">
                              <img src={image.src} alt={image.alt} loading="lazy" />
                              {image.caption ? <figcaption>{image.caption}</figcaption> : null}
                            </figure>
                          ) : null}
                          <div>
                            <h3>{item.title}</h3>
                            <p>{inline(item.body)}</p>
                          </div>
                        </article>
                      );
                    })}
                  </Cards>
                )}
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
