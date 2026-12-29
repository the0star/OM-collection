// Public addresses of the live site. Link previews and shared links need
// absolute URLs, and always point at production, even from a dev server.
const DOMAIN = "karasu-os.com";
const CDN = `https://cdn1.${DOMAIN}`;

/** Address of a path on the site in the given language. */
exports.siteURL = (lang, path = "/") =>
    `https://${lang === "en" ? "" : lang + "."}${DOMAIN}${path}`;

/** Full-size card art. `uniqueName` may end in "_b" for the bloomed version. */
exports.cardArtURL = (uniqueName) =>
    `${CDN}/images/cards/L/${encodeURIComponent(uniqueName)}.jpg`;
