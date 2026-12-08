export default {
  "*": "prettier --check --ignore-unknown",
  "*.{js,jsx,ts,tsx,mjs,cjs,astro}": "oxlint --deny-warnings",
  "*.{ts,tsx}": () => "npm run typecheck",
};
