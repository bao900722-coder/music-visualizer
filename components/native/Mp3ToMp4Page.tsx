import { siteConfig } from "../../lib/site-config";
import { Closing, Faq, HeroTool, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import VisualizerStudio from "./VisualizerStudio";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

/**
 * /mp3-to-mp4-visualizer/: the approved words rendered in the site's own
 * system, in the same family as /audio-spectrum-visualizer/ — the same
 * engine in the hero, already the Record & download flow, then the copy
 * as Sections, the FAQ and the closing back into the tool. Content only:
 * no new look, tool, dependency, sign-in or price.
 */
export default function Mp3ToMp4Page({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const primary = ctas.find((c) => c.primary) ?? ctas[0];
  const secondary = ctas.find((c) => c !== primary && !c.primary);
  const closing = sections.find((sec) => sec.id === "start");
  const body = sections.filter((sec) => sec.id !== "start");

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
          // The "visualizer" copy describes the tool in the hero above it, so
          // its anchor stays on the tool; the section reads under its own id.
          return (
            <Section key={sec.id} id={sec.id === "visualizer" ? "about-the-tool" : sec.id} title={sec.title} lead={sec.body} />
          );
        })}
        <Section id="related" title="Related pages">
          <p>
            Picking how the video should move? The{" "}
            <a href="/music-visualizer-styles/">music visualizer styles</a> page compares the
            frequency-bars, waveform and radial-pulse styles live on the same track, in the same
            tool.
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
