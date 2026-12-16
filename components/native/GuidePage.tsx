import { siteConfig } from "../../lib/site-config";
import { Cards, Closing, Faq, Section, inline } from "@/components/Layout";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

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
        <div className="ss-doc">
          <PageIntro h1={content.h1} lede={inline(content.heroText ?? "")} />
          {sections.map((sec) => {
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
            return (
              <Section key={sec.id} id={sec.id} title={sec.title} lead={sec.body}>
                {faq.length > 0 ? <Faq items={faq} /> : null}
              </Section>
            );
          })}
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
