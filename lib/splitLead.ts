/**
 * Split a body into its lead sentence and the remainder, so a list item can
 * be scanned: the bold phrase carries it, the quiet detail sits underneath.
 * Used by the home page's step list and the contact page's write list.
 */
export function splitLead(body: string): { lead: string; detail?: string } {
  const text = String(body ?? "").trim();
  const cut = text.indexOf(". ");
  if (cut === -1) return { lead: text };
  return { lead: text.slice(0, cut + 1), detail: text.slice(cut + 2) };
}
