import { siteConfig } from "../../lib/site-config";
import { Closing, Faq, HeroTool, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import VisualizerStudio from "./VisualizerStudio";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

/**
 * /music-visualizer-styles/: the approved words rendered in the site's own
 * system, in the same family as /audio-spectrum-visualizer/ — the tool itself
 * on the first screen (same header, footer, type, palette and sections), then
 * the copy as Sections, the FAQ, and the closing back into the tool. Content
 * only: no new look, tool, dependency, sign-in or price.
 */
export default function StylesPage({ content }: NativeRouteProps) {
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
        <HeroTool id="visualizer" title={content.h1} intro={content.heroText ?? ""}>
          <VisualizerStudio ui={t} lang="en" payLive={siteConfig.publicSalesAllowed === true} />
        </HeroTool>
        {sections.map((sec) => (
          // The "visualizer" copy describes the tool in the hero above it, so
          // its anchor stays on the tool; the section reads under its own id.
          <Section key={sec.id} id={sec.id === "visualizer" ? "about-the-tool" : sec.id} title={sec.title} lead={sec.body} />
        ))}
        <Section id="related" title="Related pages">
          <p>
            The same engine, preset for other jobs: the{" "}
            <a href="/audio-spectrum-visualizer/">Audio Spectrum Visualizer</a> opens it already set to the spectrum
            style, and the <a href="/mp3-to-mp4-visualizer/">MP3 to MP4 Visualizer</a> sets it to audio in, video out.
          </p>
        </Section>
        {faq.length > 0 ? (
          <Section id="faq">
            <Faq items={faq} />
          </Section>
        ) : null}
        <Closing
          title={primary?.label ?? "Compare the styles live"}
          line={content.heroText ?? ""}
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
