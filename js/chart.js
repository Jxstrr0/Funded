// Canvas candlestick chart on a fixed full-session axis (78 slots).
import { SESSION } from './config.js';

const COL = {
  up: '#2FBF71',
  down: '#E5484D',
  ink: '#F2F5FA',
  dim: 'rgba(242,245,250,0.5)',
  grid: 'rgba(242,245,250,0.07)',
  flag: '#FFD84A',
  bg: '#0A1424',
};

export class Chart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.data = null;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.data) this.draw(this.data);
  }

  /**
   * @param {{candles: Array<{o,h,l,c}>, last: number, avg: number|null, qty: number,
   *          news: Array<{candle:number, revealed:boolean, dir:number, hidden?:boolean}>, slot: number,
   *          fills?: Array<{candle:number, price:number, dir:number, pnl?:number}>,
   *          halts?: Array<{from:number, to:number}>, review?: boolean}} d
   * fills: your trades (dir +1 buy/call, -1 sell/put, 0 flatten/close), pnl when one closed a position.
   * halts: halted candle ranges. review: label each closed trade's P&L (end-of-day review).
   */
  draw(d) {
    this.data = d;
    const { ctx, w, h } = this;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);

    const fs = Math.max(8, Math.round(w * 0.03));
    const axisH = fs + 4;
    ctx.font = `600 ${fs}px 'Libre Franklin', system-ui, sans-serif`;
    // Price gutter fits the widest label (4-digit futures prices need more room).
    const sample = String(Math.floor(d.last)).replace(/\d/g, '0') + '.00';
    const labelW = Math.max(fs * 3.6, ctx.measureText(sample).width + 7);
    const plotL = 1;
    const plotR = w - labelW;
    // Keep the strip the news line sits on clear, so it never covers the price.
    const plotT = Math.round(w * 0.065);
    const plotB = h - axisH;
    const slots = SESSION.candles;
    const slotW = (plotR - plotL) / slots;

    // Price range from what's drawn, plus the avg line.
    let lo = Infinity, hi = -Infinity;
    for (const c of d.candles) { if (c.l < lo) lo = c.l; if (c.h > hi) hi = c.h; }
    if (d.avg) { lo = Math.min(lo, d.avg); hi = Math.max(hi, d.avg); }
    if (!isFinite(lo)) { lo = d.last; hi = d.last; }
    const minSpan = d.last * 0.006;
    if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;
    const y = (p) => plotB - ((p - lo) / (hi - lo)) * (plotB - plotT);

    ctx.font = `600 ${fs}px 'Libre Franklin', system-ui, sans-serif`;
    ctx.textBaseline = 'middle';

    // Grid: 4 price levels. A label the last-price tag would cover is skipped.
    const ly = y(d.last);
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = COL.dim;
    ctx.textAlign = 'left';
    for (let i = 0; i <= 3; i++) {
      const p = lo + ((hi - lo) * (i + 0.5)) / 4;
      const yy = Math.round(y(p)) + 0.5;
      ctx.beginPath(); ctx.moveTo(plotL, yy); ctx.lineTo(plotR, yy); ctx.stroke();
      if (Math.abs(yy - ly) > fs * 1.25) ctx.fillText(p.toFixed(2), plotR + 3, yy);
    }

    // Time axis: hour ticks, labelled. An hour with a news marker under it
    // drops its number, so the marker reads cleanly.
    const markX = d.news.filter((n) => !n.hidden).map((n) => plotL + (n.candle + 0.5) * slotW);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let hr = 10; hr <= 16; hr++) {
      const slot = ((hr * 60 - SESSION.marketOpenMinute) / SESSION.candleMinutes);
      const xx = Math.round(plotL + slot * slotW) + 0.5;
      ctx.strokeStyle = COL.grid;
      ctx.beginPath(); ctx.moveTo(xx, plotT); ctx.lineTo(xx, plotB); ctx.stroke();
      ctx.fillStyle = COL.dim;
      const tx = Math.min(xx, plotR - fs / 2);
      if (!markX.some((mx) => Math.abs(mx - tx) < fs * 0.9)) ctx.fillText(String(hr > 12 ? hr - 12 : hr), tx, plotB + 3);
    }

    // News markers on the time axis.
    for (const n of d.news) {
      if (n.hidden) continue; // Blind News mandate: no marker until the headline hits
      const cx = plotL + (n.candle + 0.5) * slotW;
      const cy = plotB + 1 + fs * 0.45;
      const s = fs * 0.42;
      ctx.beginPath();
      if (!n.revealed) {
        ctx.fillStyle = COL.flag;
        ctx.moveTo(cx, cy - s); ctx.lineTo(cx + s, cy); ctx.lineTo(cx, cy + s); ctx.lineTo(cx - s, cy);
      } else if (n.dir > 0) {
        ctx.fillStyle = COL.up;
        ctx.moveTo(cx, cy - s); ctx.lineTo(cx + s, cy + s * 0.8); ctx.lineTo(cx - s, cy + s * 0.8);
      } else {
        ctx.fillStyle = COL.down;
        ctx.moveTo(cx, cy + s); ctx.lineTo(cx + s, cy - s * 0.8); ctx.lineTo(cx - s, cy - s * 0.8);
      }
      ctx.closePath();
      ctx.fill();
      // faint guide up the chart for upcoming news
      if (!n.revealed) {
        ctx.strokeStyle = 'rgba(255,216,74,0.25)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, plotT); ctx.lineTo(Math.round(cx) + 0.5, plotB); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Trading halts: a yellow band over the halted candles.
    for (const hz of d.halts || []) {
      const x0 = plotL + hz.from * slotW;
      const x1 = plotL + Math.min(hz.to, d.candles.length) * slotW;
      if (x1 <= x0) continue;
      ctx.fillStyle = 'rgba(255,216,74,0.14)';
      ctx.fillRect(x0, plotT, x1 - x0, plotB - plotT);
      ctx.fillStyle = COL.flag;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      if (x1 - x0 > fs * 1.6) ctx.fillText('HALT', (x0 + x1) / 2, plotT + 2);
    }

    // Candles.
    const bodyW = Math.max(1, slotW * 0.66);
    d.candles.forEach((c, i) => {
      const cx = plotL + (i + 0.5) * slotW;
      const up = c.c >= c.o;
      ctx.strokeStyle = ctx.fillStyle = up ? COL.up : COL.down;
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, y(c.h));
      ctx.lineTo(Math.round(cx) + 0.5, y(c.l));
      ctx.stroke();
      const top = y(Math.max(c.o, c.c));
      const bh = Math.max(1, y(Math.min(c.o, c.c)) - top);
      ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);
    });

    // Your fills: up-triangles for buys and calls under the price, down-triangles
    // for sells and puts over it, diamonds for flattens and closes.
    const fsz = fs * 0.38;
    for (const f of d.fills || []) {
      if (f.candle >= d.candles.length) continue;
      const cx = plotL + (f.candle + 0.5) * slotW;
      const py = y(f.price);
      ctx.beginPath();
      if (f.dir > 0) {
        const cy = py + fsz * 1.6;
        ctx.fillStyle = COL.up;
        ctx.moveTo(cx, cy - fsz); ctx.lineTo(cx + fsz, cy + fsz * 0.8); ctx.lineTo(cx - fsz, cy + fsz * 0.8);
      } else if (f.dir < 0) {
        const cy = py - fsz * 1.6;
        ctx.fillStyle = COL.down;
        ctx.moveTo(cx, cy + fsz); ctx.lineTo(cx + fsz, cy - fsz * 0.8); ctx.lineTo(cx - fsz, cy - fsz * 0.8);
      } else {
        ctx.fillStyle = COL.ink;
        ctx.moveTo(cx, py - fsz); ctx.lineTo(cx + fsz, py); ctx.lineTo(cx, py + fsz); ctx.lineTo(cx - fsz, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = COL.bg;
      ctx.lineWidth = 1;
      ctx.stroke();
      const r = d.review && f.pnl ? Math.round(f.pnl) : 0;
      if (!r) continue;
      const txt = (r > 0 ? '▲ +$' : '▼ −$') + Math.abs(r).toLocaleString('en-US');
      const below = f.dir > 0 || (f.dir === 0 && py < (plotT + plotB) / 2);
      ctx.font = `700 ${Math.round(fs * 0.85)}px 'Libre Franklin', system-ui, sans-serif`;
      ctx.textAlign = cx > plotR - fs * 3 ? 'right' : cx < plotL + fs * 3 ? 'left' : 'center';
      ctx.textBaseline = below ? 'top' : 'bottom';
      const ty = Math.max(plotT + fs, Math.min(plotB - fs, below ? py + fsz * 3 : py - fsz * 3));
      ctx.lineWidth = 3;
      ctx.strokeStyle = COL.bg;
      ctx.strokeText(txt, cx, ty);
      ctx.fillStyle = r > 0 ? COL.up : COL.down;
      ctx.fillText(txt, cx, ty);
      ctx.font = `600 ${fs}px 'Libre Franklin', system-ui, sans-serif`;
      ctx.lineWidth = 1;
    }

    // Average price line.
    if (d.avg) {
      const yy = Math.round(y(d.avg)) + 0.5;
      ctx.strokeStyle = COL.ink;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(plotL, yy); ctx.lineTo(plotR, yy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'left';
      // Label above the line, or below it when the line is near the top edge.
      const above = yy - fs - 2 > plotT;
      ctx.textBaseline = above ? 'bottom' : 'top';
      ctx.fillStyle = COL.ink;
      ctx.fillText(d.avgLabel ?? (d.qty > 0 ? 'AVG ▲ LONG' : 'AVG ▼ SHORT'), plotL + 2, above ? yy - 1 : yy + 2);
    }

    // Last price tag.
    ctx.fillStyle = COL.ink;
    ctx.fillRect(plotR + 1, ly - fs * 0.65, labelW - 1, fs * 1.3);
    ctx.fillStyle = COL.bg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.last.toFixed(2), plotR + 3, ly + 0.5);
    ctx.strokeStyle = 'rgba(242,245,250,0.35)';
    ctx.setLineDash([1, 3]);
    ctx.beginPath(); ctx.moveTo(plotL, Math.round(ly) + 0.5); ctx.lineTo(plotR, Math.round(ly) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  }
}
