// The selling funnel's one delegate. Reports paywall_shown and cta_click from the
// data-shipsite-paywall / data-shipsite-cta marks the site's cards carry, plus price_view
// when a pricing surface shows. The first install on a page wins; one report per card.
export const eventAliases = {
  paywall: "paywall_shown",
  paywall_view: "paywall_shown",
  upgrade_view: "paywall_shown",
  limit_shown: "paywall_shown",
  cta: "cta_click",
  checkout_click: "cta_click",
  upgrade_click: "cta_click",
  pricing_view: "price_view",
  price_shown: "price_view",
  plan_view: "price_view",
};

const attr = (el, name) => {
  const v = el && el.getAttribute ? el.getAttribute(name) : "";
  return typeof v === "string" ? v.trim() : "";
};

function installShipsiteFunnel(track, mayReport = () => true) {
  if (typeof window === "undefined") return null;
  const w = window;
  if (w.__shipsiteFunnelInstalled) return w.__shipsiteFunnel || null;
  w.__shipsiteFunnelInstalled = true;
  const report = (name, props) => {
    if (typeof mayReport === "function" && !mayReport()) return;
    try { track(name, props); } catch { /* the page keeps working */ }
  };
  const seen = new WeakSet();
  const info = (card) => {
    const cta = card.matches("[data-shipsite-cta]") ? card : card.querySelector("[data-shipsite-cta]");
    const props = {};
    const where = attr(card, "data-shipsite-moment") || attr(card, "data-shipsite-paywall") || attr(cta, "data-shipsite-moment");
    const offer = attr(card, "data-shipsite-offer") || attr(cta, "data-shipsite-offer") || attr(cta, "data-offer");
    const product = attr(card, "data-product") || attr(cta, "data-product");
    const experiment = attr(card, "data-experiment");
    const variant = attr(card, "data-variant");
    if (where) { props.where = where; props.moment = where; }
    if (offer) { props.offer = offer; props.offer_id = offer; }
    if (product) props.product = product;
    if (experiment) props.experiment = experiment;
    if (variant) props.variant = variant;
    return props;
  };
  const mark = (card, name) => {
    if (!card || seen.has(card)) return;
    seen.add(card);
    report(name, info(card));
  };
  const scan = () => {
    if (!mayReport()) return;
    for (const card of document.querySelectorAll("[data-shipsite-paywall]")) {
      const box = card.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) mark(card, "paywall_shown");
    }
    const priced = document.querySelector("[data-shipsite-price-view]");
    if (priced) mark(priced, "price_view");
    else if (/^\/pricing\/?$/.test(w.location.pathname) && !w.__shipsitePriceSeen) {
      w.__shipsitePriceSeen = true;
      report("price_view", {});
    }
  };
  const refresh = () => { w.__shipsitePriceSeen = false; scan(); };
  w.__shipsiteFunnel = { refresh };
  if (typeof IntersectionObserver === "function") {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target;
        if (card.hasAttribute("data-shipsite-paywall")) mark(card, "paywall_shown");
        if (card.hasAttribute("data-shipsite-price-view")) mark(card, "price_view");
      }
    }, { threshold: 0.35 });
    const watch = () => {
      for (const card of document.querySelectorAll("[data-shipsite-paywall], [data-shipsite-price-view]")) io.observe(card);
    };
    watch();
    new MutationObserver(() => { watch(); }).observe(document.documentElement, { subtree: true, childList: true });
  } else {
    scan();
    window.addEventListener("load", scan, { once: true });
  }
  document.addEventListener("click", (event) => {
    const cta = event.target && event.target.closest ? event.target.closest("[data-shipsite-cta]") : null;
    if (!cta || !mayReport()) return;
    const props = info(cta);
    const label = attr(cta, "data-cta-label") || (cta.textContent || "").trim().slice(0, 80);
    if (label) props.label = label;
    report("cta_click", props);
  }, true);
  return w.__shipsiteFunnel;
}
export { installShipsiteFunnel };
