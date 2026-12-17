"use client";

import { useState, type FormEvent } from "react";
import type { UiStrings } from "@/lib/ui-strings";

type Status = "idle" | "sending" | "ok" | "invalid" | "rate" | "error" | "network";

const STATUS_KEY: Record<Status, keyof UiStrings | null> = {
  idle: null,
  sending: "contactSending",
  ok: "contactOk",
  invalid: "contactInvalid",
  rate: "contactRateLimited",
  error: "contactError",
  network: "contactNetworkError",
};

/**
 * The contact page's working form: name (optional), email and message,
 * posted to the site's own Worker, which stores it and says whether the
 * message was kept. Every word comes from lib/ui-strings.ts.
 */
export default function ContactForm({ ui }: { ui: UiStrings }) {
  const [status, setStatus] = useState<Status>("idle");
  const t = ui;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const message = String(data.get("message") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const name = String(data.get("name") ?? "").trim();
    if (!message || !email) {
      setStatus("invalid");
      return;
    }
    setStatus("sending");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, email, name, path: window.location.pathname }),
      });
      if (res.ok) {
        setStatus("ok");
        form.reset();
      } else if (res.status === 429) {
        setStatus("rate");
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("network");
    }
  }

  const statusKey = STATUS_KEY[status];
  const statusText = statusKey ? t[statusKey] : "";

  return (
    <form className="ss-contact-form" data-shipsite-contact onSubmit={submit}>
      <div className="ss-contact-field">
        <label className="ss-contact-label" htmlFor="contact-name">
          {t.contactNameLabel} <span className="ss-optional">{t.contactOptional}</span>
        </label>
        <input id="contact-name" name="name" type="text" className="ss-input" autoComplete="name" placeholder={t.contactNamePlaceholder} />
      </div>
      <div className="ss-contact-field">
        <label className="ss-contact-label" htmlFor="contact-email">{t.contactEmailLabel}</label>
        <input id="contact-email" name="email" type="email" className="ss-input" autoComplete="email" required placeholder={t.contactEmailPlaceholder} />
      </div>
      <div className="ss-contact-field">
        <label className="ss-contact-label" htmlFor="contact-message">{t.contactMessageLabel}</label>
        <textarea id="contact-message" name="message" rows={6} className="ss-input" required placeholder={t.contactMessagePlaceholder} />
      </div>
      <button className="ss-primary ss-contact-send" type="submit" aria-busy={status === "sending"} disabled={status === "sending"}>
        {status === "sending" ? t.contactSending : t.contactSend}
      </button>
      <p className="ss-contact-status" data-shipsite-status role="status" aria-live="polite">
        {statusText}
      </p>
    </form>
  );
}
