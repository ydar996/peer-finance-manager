#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const apiBase = (process.env.RENDER_API_URL || process.env.PFM_API_URL || "").replace(/\/$/, "");
const publicDir = path.join(__dirname, "..", "peer-finance-manager", "public");

if (!apiBase) {
  console.warn("RENDER_API_URL not set — Netlify will serve UI only until you add the API proxy URL.");
}

// Marketing site on GitHub Pages (www.peerfinancemanager.com). Flip to true once
// https://www.peerfinancemanager.com serves a valid certificate.
const WWW_LIVE = false;

const redirects = [
  apiBase ? `/api/*  ${apiBase}/api/:splat  200` : null,
  "/member  /index.html  200",
  "/staff  /index.html  200",
  "/admin  /index.html  200",
  "/register  /index.html  200",
  "/platform  /index.html  200",
  "/set-password  /index.html  200",
  "/c/*/about  /cooperative-public.html  200",
  "/c/*/bylaws  /cooperative-public.html  200",
  "/c/*/apply  /cooperative-public.html  200",
  // Marketing pages live on the detached GitHub Pages site (ydar996/peer-finance-manager-home).
  // 301! forces the redirect even though the .html files still exist in public/.
  // HELD OFF until https://www.peerfinancemanager.com has a certificate: send apex
  // visitors to the local copies instead of a broken-cert page. Flip WWW_LIVE to
  // true (above) once HTTPS works on www.
  ...(WWW_LIVE
    ? [
        "/product  https://www.peerfinancemanager.com/product  301!",
        "/product.html  https://www.peerfinancemanager.com/product  301!",
        "/productngn  https://www.peerfinancemanager.com/productngn  301!",
        "/productngn.html  https://www.peerfinancemanager.com/productngn  301!",
        "/brochure  https://www.peerfinancemanager.com/brochure  301!",
        "/brochure.html  https://www.peerfinancemanager.com/brochure  301!",
        "/brochurengn  https://www.peerfinancemanager.com/brochurengn  301!",
        "/brochurengn.html  https://www.peerfinancemanager.com/brochurengn  301!",
        "/features  https://www.peerfinancemanager.com/features  301!",
        "/features.html  https://www.peerfinancemanager.com/features  301!",
        "/featuresng  https://www.peerfinancemanager.com/featuresng  301!",
        "/featuresng.html  https://www.peerfinancemanager.com/featuresng  301!",
        "/security  https://www.peerfinancemanager.com/security  301!",
        "/security.html  https://www.peerfinancemanager.com/security  301!",
        "/  https://www.peerfinancemanager.com/  301!",
      ]
    : [
        "/product  /product.html  200",
        "/productngn  /productngn.html  200",
        "/brochure  /brochure.html  200",
        "/brochurengn  /brochurengn.html  200",
        "/features  /features.html  200",
        "/featuresng  /featuresng.html  200",
        "/security  /security.html  200",
        "/  /member  302",
      ]),
]
  .filter(Boolean)
  .join("\n");

fs.writeFileSync(path.join(publicDir, "_redirects"), `${redirects}\n`, "utf8");

const buildId = process.env.NETLIFY_DEPLOY_ID || String(Date.now());
const cacheBust = buildId.slice(0, 12);
for (const htmlName of ["index.html", "cooperative-public.html", "brochure.html", "brochurengn.html", "product.html", "productngn.html", "features.html", "featuresng.html", "security.html"]) {
  const htmlPath = path.join(publicDir, htmlName);
  if (!fs.existsSync(htmlPath)) continue;
  let html = fs.readFileSync(htmlPath, "utf8");
  html = html
    .replace(/href="\/?theme\.css(?:\?v=[^"]*)?"/g, `href="/theme.css?v=${cacheBust}"`)
    .replace(/href="\/?styles\.css(?:\?v=[^"]*)?"/g, `href="/styles.css?v=${cacheBust}"`)
    .replace(/href="\/?cooperative-public\.css(?:\?v=[^"]*)?"/g, `href="/cooperative-public.css?v=${cacheBust}"`)
    .replace(/href="\/?brochure\.css(?:\?v=[^"]*)?"/g, `href="/brochure.css?v=${cacheBust}"`)
    .replace(/href="\/?product\.css(?:\?v=[^"]*)?"/g, `href="/product.css?v=${cacheBust}"`)
    .replace(/src="\/?app\.js(?:\?v=[^"]*)?"/g, `src="/app.js?v=${cacheBust}"`)
    .replace(/src="\/?flexxforms-embed\.js(?:\?v=[^"]*)?"/g, `src="/flexxforms-embed.js?v=${cacheBust}"`);
  fs.writeFileSync(htmlPath, html, "utf8");
}

console.log("Wrote Netlify _redirects", apiBase ? `(API → ${apiBase})` : "(no API proxy yet)");
console.log(`Cache-busted static assets (v=${cacheBust})`);
