export default {
  "*": "prettier --check --ignore-unknown",
  "*.{js,jsx,ts,tsx,mjs,cjs,astro}": "oxlint --deny-warnings",
  "*.{ts,tsx,mts,cts}": () => "npm run typecheck",
};
