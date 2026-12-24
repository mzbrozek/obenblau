import fontUrl from '@fontsource-variable/geologica/files/geologica-latin-full-normal.woff2?url';
const b64 = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`font ${r.status}`); const a = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const image = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
/** 1200 x 630 card: the scene, the sentence, and the same elevation drawing the reader saw. */
export async function shareCard(o: { scene: HTMLCanvasElement | null; sentence: HTMLElement; cut: SVGSVGElement; date: string }): Promise<Blob> {
  const W = 1200, H = 630, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!, css = getComputedStyle(document.body), vars = Object.fromEntries(['--fog', '--ink', '--sun', '--sun-ink', '--blue', '--soft'].map((n) => [n, css.getPropertyValue(n).trim()])), v = (n: string) => vars[n], fog = v('--fog').split(/\s+/).join(','), ink = v('--ink'), sun = v('--sun-ink');
  // Everything on screen is copied before the first wait, so choosing another place meanwhile cannot mix two outings.
  const s = o.cut.cloneNode(true) as SVGSVGElement, box = o.cut.getBoundingClientRect();
  x.fillStyle = `rgb(${fog})`; x.fillRect(0, 0, W, H); if (o.scene) x.drawImage(o.scene, 0, -40);
  const g = x.createLinearGradient(0, 210, 0, 420); g.addColorStop(0, `rgba(${fog},0)`); g.addColorStop(0.55, `rgba(${fog},.86)`); g.addColorStop(1, `rgb(${fog})`); x.fillStyle = g; x.fillRect(0, 210, W, H);
  await document.fonts.ready; x.textBaseline = 'alphabetic'; x.fillStyle = '#fff'; x.shadowColor = 'rgba(10,30,70,.5)'; x.shadowBlur = 14; x.font = '600 30px "Geologica Variable"'; x.fillText('Obenblau', 48, 64); x.shadowBlur = 0;
  const words: { t: string; b: boolean; s: boolean }[] = []; const walk = (n: Node, b: boolean, s: boolean) => { if (n.nodeType === 3) for (const t of (n.textContent ?? '').split(/(?<= )/)) { if (t) words.push({ t, b, s }); } else n.childNodes.forEach((k) => walk(k, b || (n as Element).tagName === 'STRONG', s || (n as Element).classList?.contains('sun'))); }; walk(o.sentence, false, false);
  let px = 48, py = 366; for (const w of words) { x.font = `${w.b ? 620 : 420} 36px "Geologica Variable"`; const m = x.measureText(w.t).width; if (px + x.measureText(w.t.trimEnd()).width > 500 && px > 48) { px = 48; py += 46; } x.fillStyle = w.s ? sun : ink; x.fillText(w.t, px, py); px += m; }
  x.fillStyle = v('--soft'); x.font = '400 21px "Geologica Variable"'; x.fillText(o.date, 48, H - 44);
  const bw = box.width || 600, bh = box.height || 200, w = 600, h = (bh / bw) * w; s.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); s.setAttribute('width', String(w * 2)); s.setAttribute('height', String(h * 2)); s.setAttribute('style', `color:${ink};${['--sun', '--blue', '--fog', '--ink', '--soft'].map((n) => `${n}:${v(n)}`).join(';')}`); s.querySelectorAll('[stroke-dasharray]').forEach((e) => e.remove());
  const st = document.createElementNS('http://www.w3.org/2000/svg', 'style'); st.textContent = `@font-face{font-family:G;src:url(data:font/woff2;base64,${await b64(fontUrl)});font-weight:100 900}text{font-family:G;font-size:14.5px;fill:${ink}}.soft{fill:${v('--soft')}}`; s.prepend(st);
  const i = await image('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(s))); x.drawImage(i, W - 48 - w, H - 36 - h, w, h);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('card'))), 'image/png'));
}
