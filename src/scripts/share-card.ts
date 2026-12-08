// Client-side dark-mode PNG exporter for SwishRank charts and interactive tools: turns any inline SVG chart
// or structured card into a crisp 1200x675 (2x retina) dark-mode PNG stamped with SwishRank's basketball mark
// and URL, so fans and analysts can drop charts straight into X, Bluesky, Reddit, or Discord.
import { DS_TOKENS } from "../design-system/tokens.generated.ts";
import { track } from "./analytics.ts";

const BRAND_BG = DS_TOKENS.color.bgSurface;
const BRAND_GROUND = DS_TOKENS.color.bgGround;
const BRAND_BORDER = DS_TOKENS.color.borderDefault;
const BRAND_RULE = DS_TOKENS.color.borderSubtle;
const BRAND_TEXT = DS_TOKENS.color.textPrimary;
const BRAND_MUTED = DS_TOKENS.color.textMuted;
const BRAND_ACCENT = DS_TOKENS.color.accent;
const FONT_DISPLAY = DS_TOKENS.font.display;
const FONT_STACK = DS_TOKENS.font.body;

function drawEloSphereMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 32;
  ctx.scale(s, s);

  // Orange basketball sphere
  ctx.fillStyle = BRAND_ACCENT;
  ctx.beginPath();
  ctx.arc(16, 16, 13.4, 0, Math.PI * 2);
  ctx.fill();

  // Clip seams and Elo signal curve to the sphere
  ctx.beginPath();
  ctx.arc(16, 16, 13.4, 0, Math.PI * 2);
  ctx.clip();

  ctx.strokeStyle = BRAND_GROUND;
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  ctx.moveTo(7.4, 2.5);
  ctx.bezierCurveTo(12.8, 9.8, 12.8, 22.2, 7.4, 29.5);
  ctx.moveTo(24.6, 2.5);
  ctx.bezierCurveTo(19.2, 9.8, 19.2, 22.2, 24.6, 29.5);
  ctx.stroke();

  const traceSignal = () => {
    ctx.beginPath();
    ctx.moveTo(1, 23.2);
    ctx.lineTo(11.4, 15.8);
    ctx.lineTo(16.6, 19.1);
    ctx.lineTo(29.5, 6.8);
  };

  ctx.lineJoin = "round";
  ctx.strokeStyle = BRAND_GROUND;
  ctx.lineWidth = 5.2;
  traceSignal();
  ctx.stroke();

  ctx.strokeStyle = BRAND_TEXT;
  ctx.lineWidth = 2.6;
  traceSignal();
  ctx.stroke();

  ctx.restore();
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tracking: number,
): number {
  let cursor = x;
  for (const ch of text) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
  return cursor;
}

function drawChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  urlLabel: string,
) {
  ctx.fillStyle = BRAND_BG;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = BRAND_BORDER;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  // Header brand: Elo Sphere + heavy editorial caps SWISHRANK
  drawEloSphereMark(ctx, 48, 34, 28);
  ctx.font = `700 20px ${FONT_DISPLAY}`;
  ctx.fillStyle = BRAND_TEXT;
  const afterSwish = drawSpacedText(ctx, "SWISH", 86, 55, 1.2);
  ctx.fillStyle = BRAND_ACCENT;
  drawSpacedText(ctx, "RANK", afterSwish, 55, 1.2);

  ctx.fillStyle = BRAND_MUTED;
  ctx.font = `500 16px ${FONT_STACK}`;
  const urlW = ctx.measureText(urlLabel).width;
  ctx.fillText(urlLabel, w - 48 - urlW, 55);

  // Title & subtitle
  ctx.fillStyle = BRAND_TEXT;
  ctx.font = `700 36px ${FONT_DISPLAY}`;
  ctx.fillText(title, 48, 114);

  if (subtitle) {
    ctx.fillStyle = BRAND_MUTED;
    ctx.font = `400 18px ${FONT_STACK}`;
    ctx.fillText(subtitle, 48, 146);
  }
}

function inlineSvgStyles(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const srcEls = [svg, ...svg.querySelectorAll("*")];
  const dstEls = [clone, ...clone.querySelectorAll("*")];
  const props = [
    "fill",
    "stroke",
    "stroke-width",
    "stroke-dasharray",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "opacity",
    "font-family",
    "font-size",
    "font-weight",
  ];
  srcEls.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const dst = dstEls[i] as SVGElement;
    for (const p of props) {
      const v = cs.getPropertyValue(p);
      if (v && v !== "none" && v !== "normal") dst.style.setProperty(p, v);
      else if ((p === "fill" || p === "stroke") && v === "none")
        dst.style.setProperty(p, "none");
    }
  });
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const box = svg.getBoundingClientRect();
  clone.setAttribute("width", String(Math.max(1, Math.round(box.width))));
  clone.setAttribute("height", String(Math.max(1, Math.round(box.height))));
  return new XMLSerializer().serializeToString(clone);
}

function downloadCanvas(canvas: HTMLCanvasElement, filename: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

export type SvgExportOpts = {
  svg: SVGSVGElement;
  title: string;
  subtitle?: string;
  legend?: { label: string; color: string }[];
  filename: string;
  source: string;
};

/** Exports an inline SVG chart inside a branded dark-mode SwishRank PNG card. */
export async function exportSvgCard(opts: SvgExportOpts): Promise<void> {
  const W = 1200;
  const H = 675;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(scale, scale);

  const path = location.pathname.replace(/\/$/, "");
  drawChrome(
    ctx,
    W,
    H,
    opts.title,
    opts.subtitle ?? "",
    `swishrank.com${path}`,
  );

  // Optional legend pills
  let plotTop = opts.subtitle ? 176 : 146;
  if (opts.legend?.length) {
    let lx = 48;
    ctx.font = `600 16px ${FONT_STACK}`;
    for (const item of opts.legend) {
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(lx + 6, plotTop + 8, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = BRAND_TEXT;
      ctx.fillText(item.label, lx + 18, plotTop + 14);
      lx += 36 + ctx.measureText(item.label).width;
    }
    plotTop += 34;
  }

  const plotW = W - 96;
  const plotH = H - plotTop - 48;

  // Rasterize SVG onto the plot area
  const xml = inlineSvgStyles(opts.svg);
  const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const ratio = Math.min(
      plotW / Math.max(1, img.width),
      plotH / Math.max(1, img.height),
    );
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;
    const dx = 48 + (plotW - drawW) / 2;
    const dy = plotTop + (plotH - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);
  } finally {
    URL.revokeObjectURL(url);
  }

  downloadCanvas(canvas, opts.filename);
  track("share_card_export", { source: opts.source, filename: opts.filename });
}

export type TableCardRow = {
  left: string;
  color?: string;
  mid?: string;
  right: string;
  rightColor?: string;
  badge?: string;
  badgeAccent?: boolean;
};

/** Exports a crisp dark-mode SwishRank data card (e.g. lottery sim result, today's predictions, or 2-column SOS) to PNG. */
export function exportRowsCard(opts: {
  title: string;
  subtitle?: string;
  rows: TableCardRow[];
  columns?: 1 | 2;
  filename: string;
  source: string;
}): void {
  const W = 1200;
  const cols = opts.columns === 2 && opts.rows.length > 1 ? 2 : 1;
  const perCol = Math.ceil(opts.rows.length / cols);
  const rowH = cols === 2 ? 34 : 38;
  const topY = opts.subtitle ? 180 : 150;
  const H = Math.max(630, topY + perCol * rowH + 44);
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(scale, scale);

  const path = location.pathname.replace(/\/$/, "");
  drawChrome(
    ctx,
    W,
    H,
    opts.title,
    opts.subtitle ?? "",
    `swishrank.com${path}`,
  );

  if (cols === 2) {
    const gap = 48;
    const colW = (W - 96 - gap) / 2;
    ctx.strokeStyle = BRAND_BORDER;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(W / 2, topY - 10);
    ctx.lineTo(W / 2, topY + perCol * rowH - 6);
    ctx.stroke();

    opts.rows.forEach((r, idx) => {
      const col = idx < perCol ? 0 : 1;
      const i = col === 0 ? idx : idx - perCol;
      const colX = col === 0 ? 48 : 48 + colW + gap;
      const colRight = colX + colW;
      const y = topY + i * rowH;

      if (i > 0) {
        ctx.strokeStyle = BRAND_RULE;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colX, y - 6);
        ctx.lineTo(colRight, y - 6);
        ctx.stroke();
      }
      let lx = colX;
      if (r.color) {
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(lx + 5, y + 11, 5, 0, Math.PI * 2);
        ctx.fill();
        lx += 18;
      }
      ctx.fillStyle = BRAND_TEXT;
      ctx.font = `600 16px ${FONT_STACK}`;
      ctx.fillText(r.left, lx, y + 16);

      ctx.font = `700 16px ${FONT_STACK}`;
      const rw = ctx.measureText(r.right).width;
      ctx.fillStyle = r.rightColor ?? BRAND_TEXT;
      ctx.fillText(r.right, colRight - rw, y + 16);

      if (r.mid) {
        ctx.fillStyle = BRAND_MUTED;
        ctx.font = `400 14px ${FONT_STACK}`;
        const mw = ctx.measureText(r.mid).width;
        ctx.fillText(r.mid, colRight - rw - 18 - mw, y + 16);
      }
    });
  } else {
    opts.rows.forEach((r, i) => {
      const y = topY + i * rowH;
      if (i > 0) {
        ctx.strokeStyle = BRAND_RULE;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(48, y - 6);
        ctx.lineTo(W - 48, y - 6);
        ctx.stroke();
      }
      let lx = 48;
      if (r.color) {
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(lx + 6, y + 12, 6, 0, Math.PI * 2);
        ctx.fill();
        lx += 22;
      }
      ctx.fillStyle = BRAND_TEXT;
      ctx.font = `600 18px ${FONT_STACK}`;
      ctx.fillText(r.left, lx, y + 18);

      if (r.mid) {
        ctx.fillStyle = BRAND_MUTED;
        ctx.font = `400 16px ${FONT_STACK}`;
        ctx.fillText(r.mid, 520, y + 18);
      }

      ctx.font = `600 18px ${FONT_STACK}`;
      const rw = ctx.measureText(r.right).width;
      ctx.fillStyle = r.rightColor ?? BRAND_TEXT;
      ctx.fillText(r.right, W - 48 - rw, y + 18);

      if (r.badge) {
        ctx.font = `700 16px ${FONT_STACK}`;
        const bw = ctx.measureText(r.badge).width;
        ctx.fillStyle = r.badgeAccent ? BRAND_ACCENT : BRAND_MUTED;
        ctx.fillText(r.badge, W - 48 - rw - 24 - bw, y + 18);
      }
    });
  }

  downloadCanvas(canvas, opts.filename);
  track("share_card_export", { source: opts.source, filename: opts.filename });
}

/** Copies text to clipboard and flashes a button's label briefly. */
export async function copyWithFlash(
  btn: HTMLButtonElement,
  text: string,
  doneLabel = "Copied",
  source?: string,
): Promise<void> {
  const prev = btn.textContent ?? "";
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = doneLabel;
    if (source) track("share_copy", { source });
    setTimeout(() => {
      btn.textContent = prev;
    }, 1600);
  } catch {
    // Ignore clipboard rejection in restricted contexts.
  }
}

/** Shares the current URL via Web Share when available, falling back to copying the link. */
export async function sharePage(
  btn: HTMLButtonElement,
  opts: { title?: string; text?: string; url?: string; source?: string } = {},
): Promise<void> {
  const url = opts.url ?? location.href;
  const title = opts.title ?? document.title;
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function"
  ) {
    try {
      await navigator.share({ title, text: opts.text, url });
      if (opts.source) track("share_native", { source: opts.source });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }
  await copyWithFlash(
    btn,
    opts.text ? `${opts.text}\n${url}` : url,
    "Link copied",
    opts.source,
  );
}
