import { siteConfig } from "../../lib/site-config";
import { Section, Faq, inline } from "@/components/Layout";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import ContactForm from "@/components/site/ContactForm";
import { uiStringsFor } from "@/lib/ui-strings";
import { splitLead } from "@/lib/splitLead";
import type { NativeRouteProps } from "./registry";

type Sectionish = NonNullable<NativeRouteProps["content"]["sections"]>[number];

/**
 * /contact/: the working form is the page's protagonist, "What to write
 * about" beside it, and the remaining approved sections under the row in
 * the copy's order. On a phone the form comes first, fields full-width.
 */
export default function ContactPage({ content }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as Sectionish[];
  const what = sections.find((s) => s.id === "what-to-write");
  const rest = sections.filter((s) => s.id !== "what-to-write");

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <div className="ss-doc ss-doc-contact">
          <article>
            <PageIntro h1={content.h1} lede={inline(content.heroText ?? "")} />
            <div className="ss-contact-row">
              <div className="ss-contact-main">
                <ContactForm ui={t} />
              </div>
              {what ? (
                <aside className="ss-contact-aside" id={what.id}>
                  <h2>{what.title}</h2>
                  <ul className="ss-write-list">
                    {(what.items ?? []).map((item) => {
                      const { lead, detail } = splitLead(item.body);
                      return (
                        <li key={item.title}>
                          <h3>{item.title}</h3>
                          <p>{inline(lead)}</p>
                          {detail ? <p className="ss-step-detail">{inline(detail)}</p> : null}
                        </li>
                      );
                    })}
                  </ul>
                </aside>
              ) : null}
            </div>
            {rest.map((sec) =>
              sec.id === "support-faq" && content.faq?.length ? (
                <Section key={sec.id} id={sec.id} title={sec.title}>
                  <p>{inline(sec.body ?? "")}</p>
                  <Faq
                    items={(content.faq as { question: string; answer: string }[]).map((f) => ({
                      question: f.question,
                      answer: inline(f.answer),
                    }))}
                  />
                </Section>
              ) : (
                <Section key={sec.id} id={sec.id} title={sec.title}>
                  <p>{inline(sec.body ?? "")}</p>
                </Section>
              )
            )}
          </article>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
