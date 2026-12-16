import { siteConfig } from "../../lib/site-config";
import { Section, inline } from "@/components/Layout";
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
 * the kit's Section rhythm. No bands, no pictures: the words carry the page.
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
          <PageIntro h1={content.h1} lede={lede} />
          {sections.map((sec) => (
            <Section key={sec.id} id={sec.id} title={sec.title}>
              <Paragraphs body={sec.body ?? ""} />
            </Section>
          ))}
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
