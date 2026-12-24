import '@fontsource-variable/geologica/full.css'; import './ui/style.css';
import { Engine, type FogField } from './scene/engine.ts'; import { FogModel } from './core/field.ts'; import { toLV95 } from './core/lv95.ts'; import { sunPosition } from './core/sun.ts';
import { holdBack, MIN_CHANCE, skyOver, worth, MIN, outlook, rank, sunChance, worthIt, zurich, zurichMs, type Outlook } from './core/plan.ts'; import { trips, type Trip } from './core/transport.ts';
import { newest, usable } from './core/shared.ts'; import type { Forecast, GridPoint, Home, Horizons, Place } from './core/types.ts'; import { copy, dur, metres, type Lang } from './ui/copy.ts'; import { drawCut } from './ui/cut.ts'; import { groundAt, loadGround, type Ground } from './scene/ground.ts'; import { shareCard } from './ui/share.ts'; import { skillPage, type SkillReport } from './ui/skill.ts';

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T; const q = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.slice(1));
const D = './data/'; const json = <T>(f: string): Promise<T> => fetch(D + f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
/** Private windows can block storage, so every access is optional. */
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } } };
const put = (el: Element, html: string) => { const e = el as Element & { last?: string }; if (e.last !== html) { e.last = html; e.innerHTML = html; } };
const EARLY = ['06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00'], HOUR = 60 * MIN;
interface Option { o: Outlook; trip: Trip | null }
const S = { lang: (['en', 'de'].includes(store.get('lang')!) ? store.get('lang') : navigator.language.startsWith('de') ? 'de' : 'en') as Lang, home: null as unknown as Home, day: '', early: EARLY.find((x) => x === store.get('early')) ?? '08:00', far: [1, 2, 3, 4, 5].find((x) => x === +(store.get('far') ?? 0)) ?? 3, t: Date.now(), options: [] as Option[], pick: 0, mode: 'live' as 'live' | 'replay', busy: false, tripsFailed: false, someFailed: false, missed: '', stale: false, playing: false };
let engine: Engine | null = null, ground: Ground | null = null, homes: Home[], places: Place[], hz: Horizons, grid: GridPoint[], fog: FogModel, run = 0; const rasters = new Map<number, FogField>(); const c = () => copy[S.lang];
const clockNow = () => (q.has('now') ? Date.parse(q.get('now')!) : Date.now());

/** Today until early afternoon, and tomorrow as long as the forecast reaches its evening. */
function dayChoices() { const n = clockNow(), a = zurich(n), b = zurich(zurichMs(a.date, '12:00') + 864e5).date, out: string[] = []; if (a.hour < 14) out.push(a.date); if (!fog || fog.ms.at(-1)! >= zurichMs(b, '16:00') || !out.length) out.push(b); return out; }
async function liveForecast(): Promise<Forecast> {
  const key = 'forecast-v3', hit = store.get(key); if (hit) { try { const f = JSON.parse(hit) as Forecast; if (usable(f, grid.length, Date.now(), HOUR)) return f; } catch { /* unreadable: load a fresh one */ } }
  const direct = async () => { const m = (await import('./core/openmeteo.ts')) as { fetchForecast: (g: GridPoint[], p: unknown) => Promise<Forecast> }; return m.fetchForecast(grid, await json('fog-params.json')); };
  const f = await newest(grid.length, Date.now(), () => json<Forecast>('forecast.json'), direct); store.set(key, JSON.stringify(f)); return f;
}
function useForecast(f: Forecast) { fog = new FogModel(f, grid); rasters.clear(); }
const raster = (h: number, blend: number) => { const k = h * 100 + blend; let r = rasters.get(k); if (!r) rasters.set(k, (r = fog.raster(h, blend))); return r; };

function setTime(ms: number, fromPlan = false) {
  const a = fog.ms[0], b = fog.ms.at(-1)!; S.t = Math.min(b, Math.max(a, ms)); const { h, k } = fog.slot(S.t);
  if (engine) { const at = S.options[S.pick]?.o.place ?? S.home, A = fog.at(S.home.lat, S.home.lon, S.t).upperCloud, B = fog.at(at.lat, at.lon, S.t).upperCloud; engine.setOvercast(A * 0.35 + B * 0.65); engine.setTime(S.t); const next = Math.min(h + 1, fog.ms.length - 1); engine.setFog(raster(h, next), raster(next, h), k); }
  const alt = sunPosition(S.t, 46.9, 8.2).altitude; document.body.dataset.light = alt < -3.5 ? 'night' : alt < 5 ? 'gold' : 'day';
  const z = zurich(S.t); $('#clock').innerHTML = `${z.time}<small>${new Intl.DateTimeFormat(S.lang === 'de' ? 'de-CH' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Zurich' }).format(S.t)}</small>`;
  const r = $<HTMLInputElement>('#scrub'); r.value = String((S.t - a) / (b - a)); r.setAttribute('aria-valuetext', `${z.date} ${z.time}`); if (!fromPlan) paintCut();
}
async function plan() {
  if (S.mode === 'live' && !dayChoices().includes(S.day)) S.day = dayChoices()[0]; // the day moved on while the page was open
  const id = ++run, day0 = zurichMs(S.day, '05:30'), end = zurichMs(S.day, '21:30'), now = clockNow(), after = S.mode === 'replay' ? day0 : Math.max(zurichMs(S.day, S.early), now + 10 * MIN); S.tripsFailed = S.someFailed = false;
  const H = toLV95(S.home.lat, S.home.lon), way = (p: Place) => { const P = toLV95(p.lat, p.lon); return 35 + (Math.hypot(P.e - H.e, P.n - H.n) / 1000 / 62) * 60 + p.walkMin; }, est = (p: Place) => after + way(p) * MIN;
  const reach = places.filter((p) => S.mode === 'replay' || way(p) < S.far * 60 + 45), all = rank(reach.map((p) => outlook(p, S.mode === 'replay' ? day0 : est(p), end, hz, fog))).filter(worthIt);
  if (S.mode === 'replay') { S.options = all.sort((a, b) => b.expectedMin - 1.1 * way(b.place) - (a.expectedMin - 1.1 * way(a.place))).slice(0, 5).map((o) => ({ o, trip: null })); const near = S.options[0]; S.options.sort((a, b) => b.o.expectedMin - a.o.expectedMin); S.busy = false; done(Math.max(0, S.options.indexOf(near))); return; }
  const linked = hash.get('to'), linkedPlace = places.find((p) => p.id === linked), first = all.find((o) => o.place.id === linked) ?? (linkedPlace && outlook(linkedPlace, est(linkedPlace), end, hz, fog)), top = (list: Option[]) => { const l = list.sort((a, b) => score(b) - score(a)), five = l.slice(0, 5), own = l.find((x) => x.o.place.id === linked); if (own && !five.includes(own)) five[4] = own; return five; }, score = (x: Option) => x.o.expectedMin;
  // The estimate only sorts out hopeless places. A linked place is always looked up, its real train may arrive earlier.
  const cand = [...(first ? [first] : []), ...all.filter((o) => o !== first)].slice(0, 12), got: Option[] = []; let fails = 0, answers = 0, next = 0; S.busy = cand.length > 0; S.options = []; S.pick = 0; paint();
  let silent = false; const work = async () => { while (next < cand.length && id === run && (answers || fails < 3) && !silent) { const o = cand[next++]; try { let best: Option | null = null, bs = -1e9; const found = await trips(S.home, o.place, after + holdBack(o)); answers++; for (const t of found) { if (t.minutes > S.far * 60) continue; const x = outlook(o.place, t.arrive, end, hz, fog), sc = worth(x, t.minutes); if (worthIt(x) && sc > bs) { bs = sc; best = { o: x, trip: t }; } } if (best) { got.push(best); if (id === run) { S.options = top([...got]); paint(); } } } catch (err) { fails++; if (!answers && (err as Error).name === 'TimeoutError') silent = true; /* the service hangs: do not start another round */ } } };
  await Promise.all([work(), work(), work()]); if (id !== run) return;
  S.tripsFailed = fails > 0 && !answers; S.someFailed = fails > 0 && answers > 0; S.options = top(S.tripsFailed ? cand.filter(worthIt).map((o) => ({ o, trip: null })) : got); S.busy = false; done();
}
function done(first = 0) { const want = hash.get('to'), at = S.options.findIndex((x) => x.o.place.id === want); S.missed = want && at < 0 ? places.find((p) => p.id === want)?.name ?? '' : ''; S.pick = at < 0 ? first : at; paint(); const b = S.options[S.pick]; if (b) choose(S.pick, true); else { hash.set('from', S.home.id); hash.delete('to'); link(); setTime(S.mode === 'live' ? Math.max(clockNow(), fog.ms[0]) : zurichMs(S.day, '12:30')); } }
/** The address always describes what is on screen, so a shared link for tomorrow or a past fog day opens on that day. */
function link() { if (S.mode === 'replay' ? !S.stale : S.day !== zurich(clockNow()).date) hash.set('day', S.day); else hash.delete('day'); if (S.mode === 'live') { hash.set('after', S.early); hash.set('hours', String(S.far)); } else { hash.delete('after'); hash.delete('hours'); } history.replaceState(null, '', '#' + String(hash).replaceAll('%3A', ':')); }
function choose(i: number, first = false) {
  S.pick = i; const { o, trip } = S.options[i], p = o.place; paint(); setTime(Math.min((o.sunUntil ?? o.arrive) - 25 * MIN, trip ? Math.max(o.arrive, o.sunFrom ?? 0) + 45 * MIN : (o.sunFrom ?? o.arrive) + 75 * MIN)); hash.set('from', S.home.id); hash.set('to', p.id); link();
  if (engine) { const A = toLV95(S.home.lat, S.home.lon), B = toLV95(p.lat, p.lon), dx = B.e - A.e, dy = B.n - A.n, d = Math.hypot(dx, dy) / 1000, brg = (Math.atan2(dx, dy) * 180) / Math.PI; const phone = innerWidth < 900; engine.view(p.lat + (phone ? 0 : -0.16 * Math.cos((brg * Math.PI) / 180)) * Math.min(1, d / 50) - (phone ? 0.02 : 0), p.lon, brg, Math.max(44, Math.min(104, d * 0.95 + 20)), 13.5, first ? 0 : 2.6); }
}
function paint() {
  const at = document.activeElement as HTMLElement | null, row = at?.closest?.('#list button.row') ? true : false, id = at?.id; draw();
  if (row) document.querySelector<HTMLElement>('#list button.row[aria-checked="true"]')?.focus({ preventScroll: true }); else if (id && at !== document.activeElement) document.getElementById(id)?.focus({ preventScroll: true });
}
/** The sun in words: its end is enough when it already shines on arrival, both times otherwise, and a longer gap is named. */
function sun(o: Outlook, whole: boolean) { const L = c(), a = zurich(o.sunFrom!).time, b = zurich(o.sunUntil!).time; return `<span class="sun">${whole || o.sunFrom! - o.arrive > 20 * MIN ? L.span(a, b) : L.until(b)}</span>${o.broken ? L.broken : ''}`; }
function draw() {
  const L = c(), cols = S.mode === 'replay' ? L.colsPast : L.cols, s = $('#sentence'), noon = S.mode === 'live' ? Math.max(clockNow(), zurichMs(S.day, '10:00')) : zurichMs(S.day, '10:00'), f = fog.at(S.home.lat, S.home.lon, noon), sel = `<select id="home" aria-label="${L.home}">${homes.map((h) => `<option value="${h.id}" ${h === S.home ? 'selected' : ''}>${h.name}</option>`).join('')}</select>`; document.documentElement.lang = S.lang;
  const past = S.mode === 'replay', sky = skyOver(f, S.home.elev, past), later = noon - clockNow() > 30 * MIN || sunPosition(noon, S.home.lat, S.home.lon).altitude < 2, b = S.busy ? undefined : S.options[S.pick]; let t = sky === 'fog' ? past ? L.underPast(sel, f.top!) : L.under(sel, f.top!, later) : sky === 'fogUnderCloud' ? past ? L.overcastPast(sel) : L.overcast(sel, later) : sky === 'maybeFog' ? L.maybe(sel, f.top!) : sky === 'cloud' ? past ? L.cloudyPast(sel) : L.cloudy(sel, later) : sky === 'sun' ? L.sunny(sel, later) : past ? L.clearPast(sel) : L.clear(sel, later);
  const name = b ? `<strong>${b.o.place.name}</strong>${sky === 'fog' && b.o.place.elev < Math.round(f.top! / 50) * 50 ? L.beyond : ''}` : '';
  if (b) t += ' ' + (past ? L.best(name, sun(b.o, true)) : b.trip ? L.go(name, sun(b.o, false), zurich(b.trip.depart).time, b.o.chance >= 0.8) : L.there(name, sun(b.o, true), b.o.chance >= 0.8)); else t += ' ' + (S.busy ? L.search : L.none);
  put(s, t); const today = zurich(clockNow()).date; put($('#note'), [S.stale ? L.stale : '', S.missed && !S.busy ? L.missed(S.missed) : '', S.tripsFailed ? L.noTrips : S.someFailed ? L.someTrips : '', S.mode === 'live' ? L.when(`<select id="day" aria-label="${L.day}">${dayChoices().map((d) => `<option value="${d}" ${d === S.day ? 'selected' : ''}>${L.days[d === today ? 0 : 1]}</option>`).join('')}</select>`, `<select id="early" aria-label="${L.early}">${EARLY.map((x) => `<option ${x === S.early ? 'selected' : ''}>${x}</option>`).join('')}</select>`) + L.atMost(`<select id="far" aria-label="${L.far}">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === S.far ? 'selected' : ''}>${n === 1 ? (S.lang === 'de' ? '1 Stunde' : '1 hour') : L.hours(n)}</option>`).join('')}</select>`) : `<span class="past">${L.past(new Intl.DateTimeFormat(S.lang === 'de' ? 'de-CH' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Zurich' }).format(noon))}</span> <button id="back">${L.back}</button>`, S.mode === 'live' && !S.busy && !b ? L.hint : ''].filter(Boolean).join(' '));
  $<HTMLSelectElement>('#home').onchange = (e) => { S.home = homes.find((h) => h.id === (e.target as HTMLSelectElement).value)!; store.set('home', S.home.id); hash.delete('to'); void plan(); };
  const early = document.querySelector<HTMLSelectElement>('#early'); const dayS = document.querySelector<HTMLSelectElement>('#day'); if (dayS) dayS.onchange = () => { S.day = dayS.value; hash.delete('to'); void plan(); }; const far = document.querySelector<HTMLSelectElement>('#far'); if (far) far.onchange = () => { S.far = +far.value; store.set('far', far.value); hash.delete('to'); void plan(); }; const back = document.querySelector<HTMLElement>('#back'); if (back) back.onclick = backToLive;
  if (early) early.onchange = () => { S.early = early.value; store.set('early', S.early); hash.delete('to'); void plan(); };
  const mx = Math.max(60, ...S.options.map((x) => x.o.expectedMin)); $('#list').setAttribute('aria-label', L.list);
  $('#list').innerHTML = (S.options.length ? `<div class="row cols" aria-hidden="true"><span>${cols[0]}</span><span>${cols[1]}</span><span>${cols[2]}</span></div>` : '') + S.options.map((x, i) => `<button class="row" role="radio" aria-checked="${!S.busy && i === S.pick}" tabindex="${i === S.pick ? 0 : -1}"${S.busy ? ' aria-disabled="true"' : ''} data-i="${i}"><span class="who"><em>${x.o.place.name}</em><small>${metres(x.o.place.elev)}</small></span><span class="when">${x.trip ? `${zurich(x.trip.depart).time} → ${zurich(x.trip.arrive).time}` : `${zurich(x.o.sunFrom!).time} – ${zurich(x.o.sunUntil!).time}`}</span><span class="bar"><i style="width:${(x.o.expectedMin / mx) * 100}%"></i></span><span class="min">${dur(x.o.expectedMin)}</span></button>`).join('');
  const two = (id: string, long: string, short: string) => { $(id).innerHTML = `<span class="long">${long}</span><span class="short" aria-hidden="true">${short}</span>`; $(id).setAttribute('aria-label', long); }; two('#lang', L.lang, L.short[2]); two('#skill', L.skill, L.short[1]); $('#key').textContent = L.key(S.home.name); $('#fresh').textContent = S.mode === 'live' ? L.updated(zurich(Date.parse(fog.forecast.issued)).time) : ''; two('#replays', L.replays, L.short[0]); $('#scrub').setAttribute('aria-label', L.time); playIcon(); paintCut(); paintBars(); measure();
}
function paintCut() {
  const b = S.busy ? undefined : S.options[S.pick], box = $('#cutbox'); box.style.visibility = b ? 'visible' : 'hidden'; if (!b) return; const L = c(), p = b.o.place;
  drawCut($<SVGSVGElement>('#cut'), { home: S.home, outlook: b.o, trip: b.trip, fog, lang: S.lang, at: S.t, heightAt: ground && ((la, lo) => { const e = toLV95(la, lo); return groundAt(ground!, e.e, e.n); }) });
  const bits = b.trip ? [`${dur(b.trip.minutes)}, ${L.changes(b.trip.changes)}`, p.walkMin ? L.walk(p.walkMin) : '', L.chance(Math.round(b.o.chance * 100)), p.seasonal ? L.seasonal : '', `<a href="${b.trip.link.replace('/en?', `/${S.lang}?`)}" target="_blank" rel="noopener">${L.timetable}</a>`, p.url ? `<a href="${p.url}" target="_blank" rel="noopener">${L.operator}</a>` : '', `<button id="share">${L.share}</button>`] : [p.url ? `<a href="${p.url}" target="_blank" rel="noopener">${L.operator}</a>` : '', `<button id="share">${L.share}</button>`];
  put($('#tripline'), bits.filter(Boolean).map((x) => `<span>${x}</span>`).join('')); const sh = document.querySelector<HTMLElement>('#share'); if (sh) sh.onclick = () => void share(sh).catch((err) => { console.warn(err); say(sh, c().failed); });
}
/** Timeline: blue where your home is clear, grey where it is under fog, height by daylight. */
function paintBars() {
  const svg = $<SVGSVGElement>('#bars'), W = svg.clientWidth || 800, a = fog.ms[0], b = fog.ms.at(-1)!, n = Math.min(160, Math.floor(W / 6)); svg.setAttribute('viewBox', `0 0 ${W} 44`); let e = ''; const X = (t: number) => ((t - a) / (b - a)) * W;
  for (let i = 0; i < n; i++) { const t = a + ((i + 0.5) / n) * (b - a), f = fog.at(S.home.lat, S.home.lon, t), alt = sunPosition(t, S.home.lat, S.home.lon).altitude, day = alt > 0, h = day ? 8 + Math.min(18, alt) : 3, sunny = sunChance(f, S.home.elev) >= MIN_CHANCE; e += `<rect x="${(i * W) / n + 1}" y="${29 - h}" width="${W / n - 2}" height="${h}" rx="1.5" fill="${day && sunny ? 'var(--sun)' : 'currentColor'}" opacity="${day ? (sunny ? 1 : 0.36) : 0.2}"/>`; }
  for (let t = Math.ceil(a / 3600000) * 3600000; t <= b; t += 3600000) { const z = zurich(t); if (z.hour % (W < 500 ? 12 : 6) === 0 && X(t) > 44) e += `<text x="${X(t)}" y="43" text-anchor="${X(t) < 16 ? 'start' : X(t) > W - 16 ? 'end' : 'middle'}">${z.hour === 0 ? new Intl.DateTimeFormat(S.lang === 'de' ? 'de-CH' : 'en-GB', { weekday: 'short', timeZone: 'Europe/Zurich' }).format(t) : z.time}</text>`; } e += `<text x="0" y="43">${new Intl.DateTimeFormat(S.lang === 'de' ? 'de-CH' : 'en-GB', { weekday: 'short', timeZone: 'Europe/Zurich' }).format(a)}</text>`; svg.innerHTML = e;
}
const playIcon = () => { const b = $('#play'); b.setAttribute('aria-label', S.playing ? c().pause : c().play); b.innerHTML = S.playing ? '<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M4 1.5v13l10-6.5z"/></svg>'; };

/** Names stand on leader lines above their summits, as on an engraved viewpoint panorama. */
const els = new Map<string, HTMLElement>(); let textTop = 1e9, textRight = 0;
/** Where the headline sits, so that no name is drawn into it. */
const measure = () => { const a = $('#labels').getBoundingClientRect(), b = $('#sentence').getBoundingClientRect(); textTop = b.top - a.top; textRight = b.right - a.left; };
const widths = new Map<string, number>();
function labels() {
  if (!engine) return; const box = $('#labels'), W = box.clientWidth, H = box.clientHeight, want = [...S.options.map((x, i) => ({ p: x.o.place as Home, on: i === S.pick, home: false, r: i === S.pick ? -1 : i })), { p: S.home, on: false, home: true, r: -2 }], used: [number, number][] = [], seen = new Set<string>();
  for (const w of want.sort((a, b) => a.r - b.r)) {
    const s = engine.project(w.p.lat, w.p.lon, w.p.elev); if (!s || s.x < 10 || s.x > W - 10 || s.y < 90 || s.y > H * 0.72 || (s.y > textTop - 6 && s.x < textRight + 12)) continue;
    let el = els.get(w.p.id); if (!el) { el = document.createElement('div'); el.innerHTML = `<i></i><b>${w.p.name}<small>${metres(w.p.elev)}</small></b>`; box.append(el); els.set(w.p.id, el); }
    const kind = `lb${w.on ? ' on' : ''}${w.home ? ' home' : ''}`, key = w.p.id + kind; let full = widths.get(key); if (full === undefined) { el.className = kind; widths.set(key, (full = (el.children[1] as HTMLElement).offsetWidth)); }
    // A name leans away from its summit at 48 degrees. If it would leave the screen, the chosen place leans the other way and the others stay out.
    const reach = w.home ? full + 12 : full * 0.67 + 18, over = s.x + reach > W, flip = over && w.on && s.x - reach > 0; if (over && !flip && !w.on) { el.style.opacity = '0'; continue; }
    if (!w.home) { const span: [number, number] = flip ? [s.x - reach, s.x] : [s.x, s.x]; if (used.some(([l, r]) => s.x > l - 24 && s.x < r + 24)) continue; used.push(span); }
    seen.add(w.p.id); el.className = kind + (flip ? ' flip' : ''); const len = w.home ? 34 : w.on ? 74 : 48; el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px)`; (el.children[0] as HTMLElement).style.height = `${len}px`; (el.children[1] as HTMLElement).style.bottom = `${len - 2}px`; el.style.opacity = '1';
  }
  for (const [id, el] of els) if (!seen.has(id)) { el.style.opacity = '0'; }
}
const say = (b: HTMLElement, text: string) => { b.textContent = text; setTimeout(() => (b.textContent = c().share), 3000); };
const sorry = (err: unknown) => { console.warn(err); open(`<p>${c().failed}</p>`); };
function open(html: string) { const d = $<HTMLDialogElement>('#dialog'); d.innerHTML = html + `<button class="close">${c().close}</button>`; d.querySelector<HTMLElement>('.close')!.onclick = () => d.close(); d.onclick = (e) => { if (e.target === d) d.close(); }; d.tabIndex = -1; if (!d.open) d.showModal(); d.focus(); d.scrollTop = 0; return d; }

async function boot() {
  const canvas = $<HTMLCanvasElement>('#scene');
  const gl = (async () => { try { if (q.has('flat')) throw new Error('flat view requested'); const e = new Engine(canvas); await e.load('terrain-lights.webp'); ground = await loadGround(D); engine = e; } catch (err) { console.warn('3D scene unavailable', err); canvas.remove(); document.body.classList.add('flat'); void loadGround(D).then((g) => { ground = g; if (fog) paintCut(); }, () => { /* the drawing leaves out the way there */ }); } })();
  [homes, places, hz, grid] = await Promise.all([json<Home[]>('homes.json'), json<Place[]>('places.json'), json<Horizons>('horizons.json'), json<GridPoint[]>('fog-grid.json')]);
  S.home = homes.find((h) => h.id === (hash.get('from') ?? store.get('home'))) ?? homes.find((h) => h.name.startsWith('Zürich')) ?? homes[0];
  if (hash.has('to')) { S.early = EARLY.find((x) => x === hash.get('after')) ?? S.early; S.far = [1, 2, 3, 4, 5].find((x) => x === +(hash.get('hours') ?? 0)) ?? S.far; } // a shared outing brings its own choices, yours stay stored
  const day = hash.get('day'), known = day ? (await json<{ date: string }[]>('replays/index.json').catch(() => [])).some((r) => r.date === day) : false; try { if (known && day) { S.mode = 'replay'; S.day = day; useForecast(await json<Forecast>(`replays/${day}.json`)); } else useForecast(await liveForecast()); } catch (err) { console.warn(err); S.stale = true; const idx = await json<{ date: string }[]>('replays/index.json'); S.mode = 'replay'; S.day = idx[0].date; useForecast(await json<Forecast>(`replays/${S.day}.json`)); }
  if (S.mode === 'live') S.day = dayChoices().find((d) => d === day) ?? dayChoices()[0]; await gl; engine?.view(S.home.lat - 0.42, S.home.lon + 0.05, 172, 92, 15); setTime(zurichMs(S.day, '15:20'), true); paint(); void plan();
  const advance = (dt: number) => { if (S.playing) { const n = S.t + dt * 45 * MIN; setTime(n >= fog.ms.at(-1)! ? fog.ms[0] : n); } };
  if (engine) { engine.onFrame = (dt) => { advance(dt); labels(); }; engine.start(); } else { let was = performance.now(); const tick = (now: number) => { advance(Math.min(0.1, (now - was) / 1000)); was = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); } requestAnimationFrame(() => $('#veil').classList.add('off'));
  $<HTMLInputElement>('#scrub').oninput = (e) => { S.playing = false; playIcon(); setTime(fog.ms[0] + +(e.target as HTMLInputElement).value * (fog.ms.at(-1)! - fog.ms[0])); };
  $('#play').onclick = () => { S.playing = !S.playing; playIcon(); }; $('#lang').onclick = () => { S.lang = S.lang === 'en' ? 'de' : 'en'; store.set('lang', S.lang); paint(); setTime(S.t); };
  $('#list').onclick = (e) => { const r = (e.target as Element).closest<HTMLElement>('button.row'); if (r && !S.busy) choose(+r.dataset.i!); };
  $('#list').onkeydown = (e) => { const d = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key], n = S.options.length; if (!d || S.busy || !n) return; e.preventDefault(); choose((S.pick + d + n) % n); };
  $('#skill').onclick = () => void skill().catch(sorry); $('#replays').onclick = () => void replayMenu().catch(sorry); addEventListener('resize', () => { paintBars(); paintCut(); measure(); }); void document.fonts.ready.then(() => { widths.clear(); measure(); });
  // A train that has left is no suggestion any more: look for the next one. A forecast older than an hour is replaced first.
  const idle = () => !document.hidden && S.mode === 'live' && !S.busy && !loading;
  const gone = () => { if (idle() && S.options.some((x) => x.trip && x.trip.depart < clockNow())) void plan(); };
  const renew = () => { if (!idle() || Date.now() - Date.parse(fog.forecast.issued) <= HOUR) { gone(); return; } void goLive(true).catch(() => { /* keep the older forecast, its time is on screen */ }).finally(gone); };
  document.addEventListener('visibilitychange', renew); setInterval(renew, 5 * MIN); setInterval(gone, MIN / 2);
}
let loading = 0;
/** While something the reader asked for is loading, the background refresh stays quiet. */
async function during<T>(p: Promise<T>) { loading++; try { return await p; } finally { loading--; } }
/** Loads first and switches after, so a failed download never leaves an old fog day labelled as today. */
async function goLive(refresh = false) {
  const id = ++run; let f: Forecast; try { f = await during(liveForecast()); } catch (err) { if (id === run) { run++; S.busy = false; if (!refresh) { S.stale = true; paint(); } } throw err; } if (id !== run) return;
  if (refresh && f.issued === fog.forecast.issued) return; // nothing newer yet, so no reason to ask the timetable again
  S.stale = false; S.mode = 'live'; hash.delete('day'); if (!refresh) hash.delete('to'); useForecast(f); const d = dayChoices(); if (!refresh || !d.includes(S.day)) S.day = d[0]; await plan();
}
const backToLive = () => void goLive().catch((err) => console.warn(err));
async function replayMenu() {
  const idx = await json<{ date: string; title_en: string; title_de: string; note_en: string; note_de: string }[]>('replays/index.json'), k = S.lang; const d = open(`<h2>${c().replays}</h2><button class="opt" data-d=""><b>${c().live}</b></button>` + idx.map((r) => `<button class="opt" data-d="${r.date}"><b>${r[`title_${k}`]}</b>${r[`note_${k}`]}</button>`).join(''));
  d.querySelectorAll<HTMLElement>('.opt').forEach((b) => (b.onclick = async () => { const day = b.dataset.d; d.close(); if (!day) { backToLive(); return; } const id = ++run; try { const f = await during(json<Forecast>(`replays/${day}.json`)); if (id !== run) return; S.stale = false; hash.delete('to'); S.mode = 'replay'; S.day = day; useForecast(f); void plan(); } catch (err) { if (id === run && S.busy) void plan(); sorry(err); } }));
}
async function skill() {
  const s = await json<SkillReport>('skill.json'); open(skillPage(s, S.lang));
}
async function share(btn: HTMLElement) {
  const b = S.options[S.pick]; if (!b) return; const text = $('#sentence').cloneNode(true) as HTMLElement, sel = text.querySelector('select'); if (sel) sel.replaceWith(Object.assign(document.createElement('strong'), { textContent: S.home.name }));
  const url = location.href, blob = await shareCard({ scene: engine?.snapshot(1200, 630) ?? null, sentence: text, cut: $<SVGSVGElement>('#cut'), date: $('#clock small').textContent ?? '' }), file = new File([blob], `obenblau-${b.o.place.id}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], url, title: 'Obenblau' }); return; } catch (err) { if ((err as Error).name === 'AbortError') return; /* closed by the user; anything else falls back to a download */ } }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); try { await navigator.clipboard.writeText(url); say(btn, c().copied); } catch { /* clipboard blocked */ }
}
boot().catch((e) => { console.error(e); $('#veil').innerHTML = `<span>Obenblau<small>${S.lang === 'de' ? 'Die Karte konnte nicht geladen werden. Bitte Seite neu laden.' : 'The map could not be loaded. Please reload the page.'}</small></span>`; });
