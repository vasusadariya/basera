// MapLibre 6 locates its web worker relative to its own module URL, which breaks once Next.js bundles it.
// Copy the self-contained worker into /public at build time and point MapLibre at it (see MapView.tsx).
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "public/maplibre-gl-worker.js");
console.log("copied maplibre-gl-worker.js to public/");
