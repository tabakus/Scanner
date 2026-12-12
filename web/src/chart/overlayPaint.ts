/** Canvas helpers shared by the indicator overlays (NEXUS Капитуляция, NEXUS v2). */
export interface Coords {
  x(index: number): number | null;
  y(price: number): number | null;
}

/** A horizontal line at `price` from bar `from` to bar `to`; returns its ends, or null when off the chart. */
export function hline(
  ctx: CanvasRenderingContext2D, at: Coords, from: number, to: number, price: number,
  color: string, dash: number[] = [], width = 2,
): { xa: number; xb: number; y: number } | null {
  return segment(ctx, at, { index: from, price }, { index: to, price }, color, dash, width);
}

/** A line between two (bar, price) points. */
export function segment(
  ctx: CanvasRenderingContext2D, at: Coords, a: { index: number; price: number }, b: { index: number; price: number },
  color: string, dash: number[] = [], width = 2,
): { xa: number; xb: number; y: number } | null {
  const xa = at.x(a.index);
  const xb = at.x(b.index);
  const ya = at.y(a.price);
  const yb = at.y(b.price);
  if (xa === null || xb === null || ya === null || yb === null) return null;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(xa, ya);
  ctx.lineTo(xb, yb);
  ctx.stroke();
  ctx.setLineDash([]);
  return { xa, xb, y: ya };
}

/** A filled label of one or more lines centred on x, above or below y. */
export function tag(ctx: CanvasRenderingContext2D, x: number, y: number, lines: string[], bg: string, fg: string, below: boolean): void {
  const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 10;
  const h = lines.length * 14 + 6;
  const top = below ? y + 6 : y - h - 6;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, top, w, h, 3);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'top';
  lines.forEach((t, i) => ctx.fillText(t, x - w / 2 + 5, top + 4 + i * 14));
}

/** Plain text at a point, without a box. */
export function text(ctx: CanvasRenderingContext2D, x: number, y: number, s: string, color: string, below: boolean): void {
  ctx.fillStyle = color;
  ctx.textBaseline = below ? 'top' : 'bottom';
  ctx.textAlign = 'center';
  ctx.fillText(s, x, below ? y + 3 : y - 3);
  ctx.textAlign = 'left';
}
