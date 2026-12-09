export default {
  "*": "prettier --check --ignore-unknown",
  "*.{js,jsx,ts,tsx,mjs,cjs}": "oxlint --deny-warnings",
  "*.{ts,tsx,astro,mjs}": () => "npm run typecheck",
};
