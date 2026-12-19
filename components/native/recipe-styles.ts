// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#0d1f1a;--surface:#163028;--surface-alt:#1d3a31;--text:#eef5f0;--text-quiet:#b9cdc4;--accent:#d9f25a;--on-accent:#17251f;--secondary:#6fd3bd;--line:#2c4a40;--radius:12px;--radius-control:8px}html{background:var(--background);color:var(--text)}a{color:var(--secondary)}::selection{background:var(--accent);color:var(--on-accent)}";
