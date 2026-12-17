// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Source: src/design-system/tokens.json
// Rebuild: npm run ds:build

export const DS_TOKENS = {
  "color": {
    "bgChrome": "#040405",
    "bgGround": "#0d0d10",
    "bgSurface": "#141418",
    "bgInset": "#1a1a1f",
    "bgElevated": "#23232a",
    "bgHover": "#2c2c34",
    "textPrimary": "#fafafa",
    "textSecondary": "#d4d4d8",
    "textMuted": "#8e8e98",
    "textInverse": "#0d0d10",
    "borderSubtle": "#24242b",
    "borderDefault": "#303039",
    "borderStrong": "#44444f",
    "accent": "#ff5c1a",
    "accentHover": "#ff7c45",
    "positive": "#ff631a",
    "negative": "#73849e",
    "warning": "#ececf0",
    "danger": "#8a9bb5",
    "vizGrid": "#222228",
    "vizAxis": "#44444f",
    "vizBand": "rgb(255 255 255 / 0.03)",
    "vizLineMuted": "#686873",
    "vizBarMuted": "#686873",
    "vizTitle": "#fafafa",
    "vizFinals": "#ff5c1a",
    "vizTop6": "#ff9c6e",
    "vizPlayin": "#73849e",
    "vizLottery": "#2e313a",
    "vizSeries": [
      "#ff5c1a",
      "#4da3ff",
      "#34d399",
      "#f472b6"
    ]
  },
  "chart": {
    "tintMix": 0.54,
    "lineFaded": 0.52,
    "lineDim": 0.3,
    "bgOpacity": 0.3,
    "crosshairOpacity": 0.35,
    "lineDash": "1 3.5",
    "markerDash": "3 3",
    "strokePrimary": 2,
    "strokeHover": 3,
    "strokeSecondary": 1.5,
    "strokeBg": 1,
    "dotSize": 8,
    "dotRing": 2,
    "yLane": 48,
    "xHeight": 24
  },
  "font": {
    "display": "Space Grotesk, system-ui, -apple-system, sans-serif",
    "body": "IBM Plex Sans, system-ui, -apple-system, sans-serif",
    "mono": "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
  },
  "breakpoint": {
    "sm": 640,
    "md": 1024
  },
  "motion": {
    "fast": 100,
    "base": 150,
    "slow": 240,
    "reveal": 700,
    "ease": "cubic-bezier(0.2, 0, 0, 1)",
    "easeOut": "cubic-bezier(0.2, 0.8, 0.2, 1)"
  }
} as const;

export const DS_SURFACE_HEX = DS_TOKENS.color.bgSurface.slice(1);
