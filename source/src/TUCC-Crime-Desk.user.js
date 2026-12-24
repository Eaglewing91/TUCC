// ==UserScript==
// @name         Crime Desk
// @namespace    eaglewing.torn.tucc.crimedesk
// @version      1.0.5
// @description  Crimes 2.0 helpers on the crime pages: crime morale, pickpocketing mark colours and a moved-row guard, disposal method colours, burglary target expiry, shoplifting security, arson job difficulty and fire warnings, hustling win or lose calls, scamming best-response hints, and guide links. Highlights and advice only: never commits crimes for you.
// @author       Eaglewing [571041]
// @match        https://www.torn.com/page.php?sid=crimes*
// @match        https://www.torn.com/loader.php?sid=crimes*
// @run-at       document-start
// @grant        none
// @license      MIT
// ==/UserScript==

/*
 * Compliance
 * - Never clicks, submits or selects anything, and never asks torn.com for anything.
 * - Reads only the crime page you are viewing: its own elements, and the crime data Torn's page
 *   loads for you (page.php?sid=crimesData). The response is read as it passes; it is never changed
 *   and never requested again.
 * - Shoplifting security (torn -> shoplifting) and item values for Arson profit per nerve (torn -> items, once a
 *   day) come from the Torn API (Public key) through TUCC's shared engine, only while they're needed.
 * - The moved-row guard covers a pickpocketing row for a moment after it moves, so a tap meant for
 *   another row isn't taken. It blocks presses; it never makes one.
 * - Guide links are ordinary links to Torn's wiki that you choose to open.
 *
 * Credits
 * - Pickpocketing mark table and the moved-row idea: Crime Morale by tobytorn (MIT).
 * - Disposal method ratings: "Torn Crimes 2.0 - Disposal" by Korbrm [2931507] (MIT).
 * - Arson building burn data (rurality and flammability): the Arson guide's quick reference sheet on the
 *   Torn forums, as collected in Torn Crimes 2.0 Assistant by mat-mcc-uk.
 * - Arson recipes per scenario: Torn Arsonist's Ledger by Yukio [906148] (MIT). Fuel-count rules for jobs it
 *   doesn't list: the Arson guides on the Torn forums and Torn Arson Helper by PedroXimenez (MIT).
 * - Fuel guide stats: Torn Arson Helper by PedroXimenez (MIT).
 * - Burglary, Disposal needs, Shoplifting, Forgery, Graffiti, Card Skimming and Bootlegging rules: the Crimes 2.0
 *   In-Depth Guide series on the Torn forums (as collected in Torn Crimes 2.0 Assistant by mat-mcc-uk).
 * - Hustling bet calls: the Hustling guides on the Torn forums.
 * - Scamming solver, farm and spam timers: Crime Morale by tobytorn (MIT). Building the solver's tables once
 *   (much faster, same answers): idea from Crime Enhanced - Scamming by Pint-Shot-Riot (MIT).
 * - All reworked here for TUCC; see TUCC's Credits tab.
 */
if (typeof tucc === 'undefined' || !tucc) return;
const esc = tucc.esc;
const S = Object.assign({ morale: true, pp: true, ppGuard: true, disposal: true, burglary: true, shoplift: true, arson: true, hustling: true, huAim: 'skill', arsonMode: 'lean', arsonPpn: true, cracking: true, forgery: true, graffiti: true, skimming: true, bootleg: true, scam: true, scAlgo: 'exp', guides: true }, GM_getValue('settings', {}) || {});
const save = () => GM_setValue('settings', S);
let morale = GM_getValue('morale', null);          // { value, at }
let burglary = [];                                 // [{ title, mobileTitle, expire }]
let arsonJobs = [];                                // [{ title, areas, reqs }] from the crime data
let shops = null, shopErr = '', shopAt = 0;        // [{ name, down, total }]

const slug = () => String((location.hash.match(/#\/([^/?]+)/) || [])[1] || '').toLowerCase().replace(/[^a-z]/g, '');
const GUIDES = {
  searchforcash: 'Search_for_Cash', bootlegging: 'Bootlegging', graffiti: 'Graffiti', shoplifting: 'Shoplifting',
  pickpocketing: 'Pickpocketing', cardskimming: 'Card_Skimming', burglary: 'Burglary', hustling: 'Hustling',
  disposal: 'Disposal', cracking: 'Cracking', forgery: 'Forgery', scamming: 'Scamming', arson: 'Arson',
};

/* ---------------- reading the crime data Torn's page loads ---------------- */
// Torn's crime page asks page.php?sid=crimesData for each crime. We read a copy of the reply; the page gets the original.
(function hook() {
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const orig = W.fetch;
  if (typeof orig !== 'function' || orig.__tuccCrimeDesk) return;
  const wrapped = async function (...args) {
    const rsp = await orig.apply(this, args);
    try {
      const u = new URL(args[0] instanceof Request ? args[0].url : String(args[0]), location.origin);
      if (u.pathname === '/page.php' && u.searchParams.get('sid') === 'crimesData') {
        const body = args[1] && args[1].body;
        const type = u.searchParams.get('typeID') || (body && typeof body.get === 'function' ? body.get('typeID') : null);
        rsp.clone().json().then((d) => onCrimeData(String(type || ''), d)).catch(() => {});
      }
    } catch (e) { /* never interfere with the page */ }
    return rsp;
  };
  wrapped.__tuccCrimeDesk = true;
  W.fetch = wrapped;
})();

function onCrimeData(type, d) {
  const db = (d && d.DB) || {};
  if (typeof db.demMod === 'number') { morale = { value: Math.max(0, Math.min(100, 100 - db.demMod)), at: Date.now() }; GM_setValue('morale', morale); }
  const props = db.crimesByType && db.crimesByType.properties;
  if ((type === '12' || slug() === 'scamming') && S.scam) scamData(d);
  const tg = db.crimesByType && db.crimesByType.targets;
  if (slug() === 'arson' && Array.isArray(tg)) arsonJobs = tg.filter((t) => t && t.title).map((t) => ({ title: String(t.title), story: String(t.story || ''), areas: Number(t.areasAmount) || 1, reqs: (t.icons || []).map((i) => String((i && i.title) || '')) }));
  if (Array.isArray(props)) burglary = props.filter((p) => p && (p.title || p.mobileTitle)).map((p) => ({ title: String(p.title || ''), mobileTitle: String(p.mobileTitle || ''), expire: Number(p.expire) || 0 }));
  schedule();
  render();
}

/* ---------------- pickpocketing ---------------- */
// Mark, the activity it should show (icon position) and the builds that are worth it; level 1 = easiest.
const PP_ICON = { cycling: 0, music: 102, loitering: 136, phone: 170, running: 204, stumbling: 272, walking: 306, begging: 340 };
const ANY = ['skinny', 'average', 'athletic', 'muscular', 'heavyset'];
const MARKS = {
  'drunk man': [1, ['stumbling'], ANY], 'drunk woman': [1, ['stumbling'], ANY], 'homeless person': [1, ['begging'], ['average']],
  junkie: [1, ['stumbling'], ANY], 'elderly man': [1, ['walking'], ['skinny', 'average', 'athletic', 'heavyset']],
  'elderly woman': [1, ['walking'], ['skinny', 'average', 'athletic', 'heavyset']],
  'young man': [2, ['music'], ['skinny', 'average', 'athletic']], 'young woman': [2, ['phone'], ['skinny', 'average', 'heavyset']],
  student: [2, ['phone'], ['skinny', 'average']], 'classy lady': [2, ['phone', 'walking'], ['skinny', 'heavyset'], ['heavyset']],
  laborer: [2, ['phone'], ANY], 'postal worker': [2, ['walking'], ['average']],
  'rich kid': [3, ['walking', 'phone'], ['skinny', 'athletic', 'heavyset'], ['athletic']],
  'sex worker': [3, ['phone'], ['skinny', 'average'], ['average']], thug: [3, ['running'], ['skinny', 'average', 'athletic'], ['skinny']],
  businessman: [4, ['phone'], ['average', 'muscular', 'heavyset'], ['muscular', 'heavyset']],
  businesswoman: [4, ['phone'], ['skinny', 'average', 'athletic'], ['athletic']],
  'gang member': [4, ['loitering'], ['average', 'athletic', 'muscular'], ['average']],
  jogger: [4, ['walking'], ['athletic', 'muscular'], ['muscular']], mobster: [4, ['walking'], ['skinny']],
  cyclist: [5, ['cycling'], ['1.52 m', '5\'0"', '1.62 m', '5\'4"']],
  'police officer': [6, ['running'], ANY, ['skinny', '1.52 m', '5\'0"', '1.62 m', '5\'4"']],
};
// Your skill in the crime on screen, from Torn's own progress bar.
function crimeSkill() {
  const el = document.querySelector('[class*="currentCrime"] [class*="progressFill"][aria-label]');
  const m = /Crime skill:\s*(\d+)/i.exec(el ? el.getAttribute('aria-label') : '');
  return m ? +m[1] : null;
}
const PP_MIN_SKILL = { 1: 1, 2: 10, 3: 40, 4: 65, 5: 80, 6: 100 };   // skill where each difficulty level becomes reasonable (Pickpocketing guide)
const rowsIn = (root) => root.querySelectorAll('.crime-option, [class*="crimeOption___"]');
function markPickpocketing(root) {
  const now = Date.now(), sk = crimeSkill();
  let belowExiting = false;
  for (const row of rowsIn(root)) {
    // Moved-row guard: a row that has just moved (or sits below one leaving) is covered briefly.
    if (S.ppGuard) {
      const top = Math.round(row.getBoundingClientRect().top + window.scrollY);
      if (String(top) !== row.dataset.tcdTop) { row.dataset.tcdTop = String(top); row.dataset.tcdMoved = String(now); }
      const moved = now - Number(row.dataset.tcdMoved || 0) <= 1000;
      const locked = row.matches('[class*="locked___"]'), exiting = row.matches('[class*="exitActive___"]');
      const btn = row.querySelector('[class*="commitButtonSection___"]');
      if (btn) btn.classList.toggle('tcd-guard', !locked && (belowExiting || moved));
      belowExiting = belowExiting || exiting;
    }
    // Marks change what they're doing and Torn reuses rows, so each one is judged again every time.
    const head = row.querySelector('[class*="titleAndProps___"] > *:first-child');
    if (!head) continue;
    const text = head.textContent.trim().toLowerCase();
    const icon = row.querySelector('[class*="timerCircle___"] [class*="icon___"]');
    const pos = icon ? -parseInt(((getComputedStyle(icon).backgroundPositionY || '').match(/-?\d+/) || [''])[0], 10) : NaN;
    const b = ((row.querySelector('[class*="physicalProps___"]') || {}).textContent || '').trim().toLowerCase();
    const name = Object.keys(MARKS).find((m) => text.startsWith(m));
    let val = 'x', star = false;
    if (name) {
      const [level, acts, builds, best] = MARKS[name];
      const good = acts.some((a) => PP_ICON[a] === pos) && builds.some((x) => b.includes(x.toLowerCase()));
      val = good && !(sk != null && sk < PP_MIN_SKILL[level] - 5) ? String(level) : 'no';
      star = val !== 'no' && !!best && best.some((x) => b.includes(x.toLowerCase()));
    }
    if (row.dataset.tcdPp !== val) row.dataset.tcdPp = val;
    if (star) row.dataset.tcdBest = '1'; else delete row.dataset.tcdBest;
    head.classList.toggle('tcd-pp', !!name);
  }
}

/* ---------------- disposal ---------------- */
// Method ratings per job type: safe, moderate, unsafe, risky, dangerous.
const DISPOSAL = {
  'biological waste': [['sink'], [], ['bury'], ['burn'], ['abandon']],
  'building debris': [['sink'], [], ['abandon'], ['bury'], []],
  documents: [['burn'], [], ['bury'], ['abandon'], ['sink', 'dissolve']],
  firearm: [[], ['sink'], ['bury'], [], ['dissolve']],
  'general waste': [['bury'], ['burn'], ['abandon'], ['sink'], ['dissolve']],
  'industrial waste': [['sink'], [], ['bury'], [], ['abandon']],
  'murder weapon': [['sink'], [], [], [], ['dissolve']],
  'old furniture': [['burn'], [], ['abandon', 'sink'], ['bury'], ['dissolve']],
  'broken appliance': [['sink'], [], ['abandon'], ['bury'], ['dissolve']],
  'body part': [['dissolve'], ['sink'], [], [], []],
  'dead body': [['dissolve'], [], [], [], []],
  vehicle: [['sink'], ['burn'], ['abandon'], [], []],
};
const RISK = ['safe', 'moderate', 'unsafe', 'risky', 'dangerous'];
const D_ORDER = ['abandon', 'bury', 'burn', 'sink', 'dissolve'];
// What the method uses or needs (Disposal guide on the Torn forums).
const D_NEED = { bury: 'Shovel', burn: 'Gas Can', dissolve: 'Hydrochloric Acid' };
const D_JOBNEED = { vehicle: { sink: 'Bricks', abandon: 'Bleach + Paper Towels' }, 'murder weapon': { abandon: 'Bleach + Paper Towels' }, 'building debris': { '*': 'Wheelbarrow' }, 'industrial waste': { '*': 'Wheelbarrow' }, 'biological waste': { '*': 'Disposable Mask' }, firearm: { '*': 'Double Cut File', abandon: 'Handkerchief' }, 'body part': { bury: 'Shovel + Lye' }, 'dead body': { sink: 'Anchor + Rope', bury: 'Shovel + Lye', dissolve: 'Bonesaw + 5 Acid' } };
const titleOf = (row) => row.querySelector('[class*="flexGrow"]') || row.querySelector('[class*="crimeOptionSection"]');
const ownText = (el) => (el ? [...el.childNodes].filter((n) => !(n.classList && (n.classList.contains('tcd-tag') || n.classList.contains('tcd-life')))).map((n) => (n.nodeType === 3 ? n.textContent : '')).join('').trim() || [...el.childNodes].filter((n) => !(n.classList && (n.classList.contains('tcd-tag') || n.classList.contains('tcd-life')))).map((n) => n.textContent).join('').trim() : '');
function markDisposal(root) {
  const shop = {};
  for (const row of rowsIn(root)) {
    const t = ((row.querySelector('[class*="crimeOptionSection"]') || {}).textContent || '').trim().toLowerCase();
    const job = Object.keys(DISPOSAL).find((k) => t.startsWith(k));
    if (!job) continue;
    for (const btn of row.querySelectorAll('button[aria-label]')) {
      const m = btn.getAttribute('aria-label').trim().toLowerCase();
      const i = DISPOSAL[job].findIndex((list) => list.some((x) => m.startsWith(x)));
      if (i >= 0) btn.dataset.tcdRisk = RISK[i]; else delete btn.dataset.tcdRisk;
    }
    // Outline the safest method; where two are equally safe, the dearer one (jobs are capped daily, it gives more skill).
    const tier = DISPOSAL[job].find((l) => l.length) || [];
    const best = D_ORDER.filter((m) => tier.includes(m)).pop();
    for (const btn of row.querySelectorAll('button[aria-label]')) { const on = !!best && btn.getAttribute('aria-label').trim().toLowerCase().startsWith(best); if (btn.classList.contains('tcd-pick') !== on) btn.classList.toggle('tcd-pick', on); }
    const need = best && ((D_JOBNEED[job] || {})[best] || [(D_JOBNEED[job] || {})['*'], D_NEED[best]].filter(Boolean).join(' + '));
    tagRow(row, 'tcd-di', need ? { c: 'n', text: 'Needs ' + need } : null, titleOf(row));
    if (need) for (const x of need.split(' + ')) shop[x] = (shop[x] || 0) + 1;
  }
  const list = Object.keys(shop).map((k) => k + (shop[k] > 1 ? ' ×' + shop[k] : ''));
  if (list.length) headNote = 'Today: ' + list.join(', ');
}

/* ---------------- burglary ---------------- */
function lifeText(sec) {
  if (sec <= 0) return ['expired', 'r'];
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return [h >= 1 ? `${h}h ${m}m left` : `${m}m left`, h < 12 ? (h < 3 ? 'r' : 'a') : 'g'];
}
// An element's text without the tags we added to it.
function cleanText(el) {
  if (!el) return '';
  let t = '';
  const visit = (n) => { if (n.nodeType === 3) t += n.textContent; else if (n.nodeType === 1 && !n.classList.contains('tcd-tag') && !n.classList.contains('tcd-life')) n.childNodes.forEach(visit); };
  visit(el);
  return t.trim();
}
function markBurglary(root) {
  if (!burglary.length) return;
  const now = Math.floor(Date.now() / 1000);
  for (const row of rowsIn(root)) {
    const sec = row.querySelector('[class*="crimeOptionSection"]');
    if (!sec) continue;
    const mob = cleanText(row.querySelector('[class*="title___"]'));
    const first = sec.firstChild && sec.firstChild.nodeType === 3 && sec.firstChild.textContent.trim() ? sec.firstChild.textContent : cleanText(sec.firstElementChild || sec);
    const title = (mob || first || '').trim();
    const p = burglary.find((x) => x.expire && (x.title.trim() === title || (x.mobileTitle && x.mobileTitle.trim() === title)));
    let tag = sec.querySelector('.tcd-life');
    if (!p) { if (tag) tag.remove(); continue; }
    const [text, col] = lifeText(p.expire - now);
    if (!tag) { tag = document.createElement('span'); tag.className = 'tcd-life'; sec.appendChild(tag); }
    if (tag.textContent !== text) tag.textContent = text;
    tag.dataset.c = col;
  }
}

/* ---------------- shoplifting (Torn API, Public) ---------------- */
let shopNames = GM_getValue('shopNames', null);   // { id: name, at }
async function loadShops(force) {
  if (!force && Date.now() - shopAt < 30000) return;
  shopAt = Date.now(); shopErr = '';
  try {
    if (!shopNames || Date.now() - (shopNames.at || 0) > 86400000) {
      const c = await tucc.api('/v2/torn/crimes', {}, { ttl: 86400 });
      const crime = ((c && c.crimes) || []).find((x) => /shoplift/i.test(x.name));
      if (crime) {
        const s = await tucc.api(`/v2/torn/${crime.id}/subcrimes`, {}, { ttl: 86400 });
        shopNames = { at: Date.now() };
        ((s && s.subcrimes) || []).forEach((x) => { shopNames[x.id] = x.name; });
        GM_setValue('shopNames', shopNames);
      }
    }
    const j = await tucc.api('/v2/torn/shoplifting', {}, { ttl: 30 });
    const list = (j && j.shoplifting) || {};
    shops = Object.entries(list).map(([id, sec]) => {
      const arr = Array.isArray(sec) ? sec : [];
      return { name: (shopNames && shopNames[id]) || id, down: arr.filter((x) => x && x.disabled).length, total: arr.length };
    });
  } catch (e) {
    shopErr = e.code === 'nokey' ? 'Add a Public key in the TUCC panel to see shop security.' : String(e.message || e);
  }
  schedule(); render();
}
function markShoplifting(root) {
  if (!shops) return;
  for (const row of rowsIn(root)) {
    const t = ((row.querySelector('[class*="crimeOptionSection"]') || {}).textContent || '').trim().toLowerCase();
    const shop = shops.find((s) => t.startsWith(String(s.name).toLowerCase()));
    row.dataset.tcdOpen = shop && shop.total && shop.down === shop.total ? '1' : '';
  }
}

/* ---------------- header: morale and guide link ---------------- */
/* ---------------- arson ----------------
 * Building burn data: rurality (how long the fire crew takes) and flammability (how fast it burns),
 * 1 to 5, from the Arson guide's quick reference sheet on the Torn forums. */
const ARSON_LOC = { 'Bazaar': '24', 'Beach Hut': '35', 'Firework Store': '20', 'Fishing Hut': '55', 'Forgery Workshop': '53', 'Hunting Lodge': '54', 'Lifeguard Hut': '34', 'Mobile Home': '34', 'Restroom': '31', 'Self Storage Container': '43', 'Shack': '45', 'Tool Shed': '35', 'Yurt': '35', 'Adult Store': '23', 'Apartment': '13', 'Arcade': '24', 'Barbershop': '22', 'Bookies': '14', 'Bordello': '34', 'Bungalow': '33', 'Cafe': '34', 'Candle Shop': '25', 'Chiropractors Office': '22', 'Cleaning Agency': '33', 'Clock Tower': '14', 'Clothing Store': '14', 'Community Center': '14', 'Cottage': '44', 'Cyber Cafe': '12', 'Dental Surgery': '20', 'Detective Agency': '23', 'Diner': '43', 'Drugs Lab': '34', 'Flower Shop': '23', 'Funeral Parlor': '34', 'Game Shop': '22', 'Gas Station': '25', 'Hair Salon': '22', 'Hardware Store': '34', 'Homeless Camp': '24', 'Jewelry Store': '23', 'Lingerie Store': '23', 'Liquor Store': '24', 'Loanshark Office': '23', 'Mechanic Shop': '34', 'Music Store': '23', 'Pharmacy': '23', 'Police Safehouse': '23', 'Printing Store': '25', 'Suburban Home': '33', 'Tattoo Parlor': '24', 'Toy Shop': '24', 'Travel Agent': '13', 'Art Gallery': '24', 'Bank': '12', 'Barn': '00', 'Bowling Alley': '14', 'Car Showroom': '24', 'Car Wash': '32', 'Cinema': '15', 'Distillery': '45', 'Farmhouse': '54', 'Fire Station': '21', 'Furniture Store': '35', 'Grocery Store': '23', 'Gym': '12', 'Laboratory': '53', 'Lakehouse': '43', 'Law Firm': '23', 'Library': '35', 'Medical Center': '23', 'Motorcycle Club': '44', 'Newspaper Office': '14', 'Nightclub': '14', 'Office Block': '13', 'Penthouse': '13', 'Pest Control Hub': '24', 'Police Station': '13', 'Private Security': '22', 'Pub': '24', 'Recording Studio': '44', 'Restaurant': '14', 'Strip Club': '13', 'Subway': '23', 'Townhouse': '23', 'Ad Agency': '13', 'Arms Warehouse': '45', 'Bus Terminal': '12', 'Chemical Plant': '55', 'Church': '34', 'College': '23', 'Fertilizer Plant': '55', 'Hotel': '24', 'Luxury Villa': '43', 'Manor House': '43', 'Paper Mill': '45', 'Post Office': '24', 'Raceway': '25', 'Ranch': '54', 'Recycling Facility': '45', 'Slaughterhouse': '42', 'Supermarket': '24', 'Theater': '25', 'Warehouse': '44', 'Aircraft Hangar': '55', 'Casino': '14', 'Castle': '52', 'Cruise Line': '14', 'Data Center': '51', 'Electrical Substation': '41', 'Factory': '44', 'Foundry': '42', 'Hospital': '13', 'Palace': '53', 'Shopping Mall': '14', 'Sports Arena': '14', 'TV Studio': '23', 'Waste Facility': '55' };
const CREW_SEC = [30, 60, 120, 240, 480], BURN_RATE = [0.4, 0.8, 1.2, 1.6, 2.0];
// Icons that only say why the client wants the fire. Every other icon is a condition on the job.
const ARSON_MOTIVES = new Set(['vendetta', 'business', 'emotional', 'intimidation', 'cover-up', 'criminal', 'superstition', 'ideological', 'redevelopment', 'fraud']);
const arsonConditions = (list) => list.map((x) => String(x).trim()).filter((x) => x && !ARSON_MOTIVES.has(x.toLowerCase()));
// A burn level or fuel type is asked for, but the icon's text doesn't say which.
const arsonUnclear = (list, r) => { const t = list.join(' | '); return (/minimum damage|maximum damage|damage range/i.test(t) && r.min == null && r.max == null) || (/specific accelerant/i.test(t) && !r.only); };
function arsonReqs(list) {
  const t = list.join(' | '), num = (re) => { const m = re.exec(t); return m ? +m[1] : null; };
  const rng = /between (\d+)\D+?(\d+)/i.exec(t);
  return { total: /total destruction/i.test(t), min: rng ? +rng[1] : num(/(?:more than|at least|minimum of?) (\d+)/i), max: rng ? +rng[2] : num(/(?:less than|no more than|at most|maximum of?) (\d+)/i),
    accidental: /accidental|insurance/i.test(t), deliberate: /suspicious/i.test(t), seen: /visib/i.test(t), evidence: /evidence/i.test(t),
    only: ((/(solid|liquid|gaseous)/i.exec(t) || [])[1] || '').toLowerCase() };
}
// Which fuel to use, from the Torn wiki's item effects and the Arson guides. Lists run best first.
const FUEL = {
  plain: ['Gasoline', 'Diesel', 'Kerosene'],                       // cheap and strong; Diesel is safer to stoke
  quiet: ['Kerosene', 'Potassium Nitrate', 'Oxygen'],                // insurance or accidental: low suspicion only (Diesel and Thermite are not)
  loud: ['Gasoline'],                                                // must look deliberate
  seen: ['Diesel', 'Gasoline'],                                      // must be highly visible
  liquid: ['Gasoline', 'Diesel', 'Kerosene'],
  solid: ['Potassium Nitrate', 'Magnesium', 'Thermite'],
  gaseous: ['Oxygen', 'Methane', 'Hydrogen'],
};
const SHORT = { 'Fire Extinguisher': 'Extinguisher', 'Potassium Nitrate': 'Nitrate', Magnesium: 'Magnesium', Oxygen: 'Oxygen', Methane: 'Methane', Hydrogen: 'Hydrogen' };
// Items you have, read from the item picker on the page you're viewing (null when it isn't shown).
let owned = null;
function readOwned(root) {
  const btns = root.querySelectorAll('[class*="itemSelector"] button[aria-label], [class*="itemCellWrap"] button[aria-label]');
  if (!btns.length) return;
  owned = {};
  for (const b of btns) {
    const l = b.getAttribute('aria-label') || '';
    const name = Object.keys(SHORT).concat(['Gasoline', 'Diesel', 'Kerosene', 'Thermite', 'Blanket', 'Sand', 'Fire Extinguisher']).find((n) => l.toLowerCase().includes(n.toLowerCase()));
    if (name) owned[name] = !b.disabled && !/\b0 (owned|left|in inventory)|none|not owned|unavailable|locked/i.test(l);
  }
}
const has = (n) => !owned || owned[n] !== false && (owned[n] === true || !Object.keys(owned).length);
const pick = (list) => list.find(has) || null;
function arsonJob(title, areas, reqList) {
  const r = arsonReqs(reqList);
  const code = ARSON_LOC[title];
  let c = 'g', head = 'Easy', reach = 100, hard = false;
  if (((!code || code[0] === '0') && (r.total || r.min != null)) || arsonUnclear(reqList, r)) { c = 'n'; head = '?'; }
  if (head !== '?' && code && code[0] !== '0') {
    const crew = CREW_SEC[code[0] - 1], rate = BURN_RATE[code[1] - 1], need = r.total ? 100 : r.min;
    reach = Math.min(100, Math.round(crew * rate));
    if (r.max != null) { c = 'a'; head = r.min != null ? r.min + '–' + r.max + '%' : 'Under ' + r.max + '%'; }
    else if (need != null && reach < need) { c = 'r'; head = 'Hard'; hard = true; }
    else if (need != null && crew - need / rate < 30) { c = 'a'; head = 'Tight'; }
    else { c = 'g'; head = 'Easy'; }   // no damage target: any successful burn pays
  }
  // Starting fuel: the client's rules first, then the cheapest strong option you have.
  const list = r.only ? FUEL[r.only] : r.accidental ? FUEL.quiet : r.deliberate ? FUEL.loud : r.seen ? FUEL.seen : FUEL.plain;
  // How many (Arson guides on the Torn forums): a job with no damage target succeeds on 1 fuel whatever the
  // size; total destruction needs a fuel per flame symbol (area) plus one; "less than" needs just 1 solid.
  const need = r.total ? 100 : r.min;
  const list2 = r.max != null && !r.only ? ['Potassium Nitrate'].concat(list) : list;
  const fuel = pick(list2) || list2[0];
  let n = 1;
  if (need != null) n = need >= 75 ? Math.min(areas + 1, 5) : Math.max(1, Math.ceil(areas * need / 100));
  const add = [];
  if (hard && !r.accidental) { const x = pick(r.only === 'gaseous' || r.only === 'liquid' ? [] : ['Thermite', 'Magnesium']); if (x) add.push(x); }
  if (r.deliberate && !r.only && has('Magnesium') && !add.includes('Magnesium')) add.push('Magnesium');   // suspicion must be high
  if (r.seen && !r.only) {   // visibility must be high: Diesel and Magnesium raise it
    const mag = has('Magnesium');
    if (mag && !add.includes('Magnesium')) add.push('Magnesium');
  }
  if (r.only === 'gaseous' && c === 'g') c = 'a';   // gas alone burns poorly and crits more: go steady
  if (r.accidental && r.max == null && (!r.only || r.only === 'gaseous') && has('Methane') && fuel !== 'Methane') add.push('Methane');
  // Big total-destruction jobs: a fuel per area plus one Oxygen (it spreads to every area) instead of the extra fuel.
  if (need >= 75 && areas >= 2 && !r.only && !hard && FUEL.liquid.includes(fuel) && has('Oxygen')) { add.push('Oxygen'); n = Math.min(areas, 5); }
  const plan = (r.evidence ? 'Plant, ' : '') + n + '× ' + (SHORT[fuel] || fuel) + (add.length ? ' + ' + add.map((x) => SHORT[x] || x).join(' + ') : '');
  return { c, text: head, plan, simple: !r.total && r.min == null && r.max == null && !r.only && !r.seen && !r.deliberate };
}
// Tested recipe for each job, by its scenario name: what to light it with, what to place, what to stoke
// with and when. Data from Torn Arsonist's Ledger by Yukio [906148] (MIT). Fields: name|igniter|place|stoke|dampen|evidence|payout range in $k.
// g Gasoline, d Diesel, k Kerosene, n Potassium Nitrate, m Magnesium, t Thermite, o Oxygen, e Methane, h Hydrogen,
// f Flamethrower, l Lighter, b Blanket; ? = optional.
const ARSON_RECIPES = new Map(`
A Black Mark|F|g1|f1?@late|||210-220
A Thong of Lice and Fire|F|h1|e1@early|||220-220
Burning Ambition|F|g3||||46-130
Burning Calories|F|g4||||100-100
Child's Play|F|g2||||23-43
Cooked and Burned|F|g1|||Ammonia|73-79
Final Cut|F|g3|f1?@98%|||140-180
From the Ashes|F|g4||||120-170
Going Viral|F|g3||||160-190
Green With Envy|F|g3||||120-130
Hot Pursuit|F|g1||||14-50
Kindling Spirits|F|g4||||92.5-92.5
Needles to Say|F|g2||||39-45
Off the Market|F|h1|h1@early|||155-210
Old School|F|g4||||62.5-77
One Rotten Apple|F|g2||||180-190
Party Pooper|F|g2||||62-62
Raze the Steaks|F|g5||||250-260
Burn the Deck|F|g4||||96-130
Boom Industry|L|g3||||100-130
Igniting Curiosity|F|g4|||Sumo Doll|250-280
Burn Rubber|F|g2|||Mayan Statue|67-82
Hot out of the Gate|F|g2|||Gold Tooth|91-96
Bald Faced Destruction|F|g3|||Raw Ivory|245-270
Blaze of Glory|F|g2|f2@late||Toothbrush|180-200
A Treat for the Tricked|F|g2|||Kabuki Mask|71-110
Muscling In|F|g2,m1|||Syringe|90.5-200
Banking on It|F|g3|||Stapler|180-220
Planted|L|g1|||Pele Charm|120-130
Flame and Fortune|F|k3||||580-700
Cache and Burn|F|k4||||490-510
Lock, Stock, and Barrel|F|h1|h1@early|||220-240
Letter of the Law|F|h1|h2@early|||360-410
Gentrifried|F|g2|n2|||230-230
A Burnt Child Dreads the Fire|F|h1|h1@late|||200-290
A Dirty Job|F|g2||||32-43
A Fungus Among Us|F|g2||||34-46
A Hot Lead|F|g6||||22-44
A Mug's Game|F|g2||||55-55
A Problem Shared|F|g4|f1|||180-180
A Rash Decision|L|g1|g1@late|||11-17
All Mouth and Trousers|F|g2|||Diamond Ring|56-78
Always Read the Label|F|g5|f1|||170-170
Anon Starter|F|g1||||31-33
Apart of the Problem|F|g4|f1@late|||240-300
Ash or Credit?|F|h1|h1@early|||180-230
Ashes to Ancestors|F|g5||||90-90
Back, Sack, and Crack|F|h2||||300-320
Baewatch|F|g1||||13-16
Bagged and Tagged|F|g1||||1.6-19
Bang For Your Buck|F|g1|||Grenade|44-50
Beach Bum|F|g2||||18-20
Beat the Odds|L|g4||||330-350
Beggars Can't be Choosers|F|g5,t1,m1||||480-570
Body of Evidence|F|g4|n1|||105-105
Bone of Contention|L|g1||b1||13-43
Boxing Clever|F|g2||||300-360
Bright Spark|L|h2|h1@early|||275-275
Burn After Screening|F|g4||||100-120
Burn Notice|F|g2,t1||||175-180
Burned by Stupidity|L|k1||||25-33
Burned Cookies|F|d8|o1@early|||81-310
Burning Liability|L|h2|h1@late|||160-160
Burning Memory|F|g2||||32-40
Burning Through Cash|F|h1||||105-120
Burnt Ends|L|g4|l1?@late|||170-190
Burn up the Dancefloor|F|g2||||175-190
Camera Tricks|F|g3|h1@late|||115-120
Carrying a Torch|F|g4||||44.5-90
Chance of Redemption|F|g2||||59-82
Charcoal Sketch|F|g3||||39-68
Chasing Targets|F|g1||||24-37
Checking Out|L|h1|h1@early|||230-360
Claim to Flame|F|g2||||33.5-43
Clean Sweep|F|g2,n1|d1,d2?@late|||150-150
Cleansed Through Fire|F|d1,k1||||46-230
Clinical Exposure|L|g1|||Opium|165-180
Cold Brew Reality|L|k2|e1@early|||140-170
Cold Feet|F|g2,n1|d1@late|||120-120
Cook it Rare|L|k3|e2@early|||330-380
Cooking the Books|F|g2||||25-38
Cop Some Heat|F|g2||||19-63
Crafty Devil|L|g1||||100-106
Crisp Bills|F|g2||||39-52
Curtain Call|L|h1||||57-79
Cut Corners|L|h1|h1|||200-230
Daddy's Girl|L|k1|e1,h1@early|||330-330
Damned If You Don't|L|g1||||74-150
Dead Giveaway|L|k1||||29-29
The Devil's in the Details|F|d1|n1|||130-130
Dine and Dash|L|h1|h1@early|||95-95
Dirty Money|L|k3||||360-420
Disco Inferno|L|g1,h1,e1||||48-140
Don't Hate the Player|F|g2||||32-37
Eight Lives|F|g1||||6-9
Emotional Wreck|F|g3,m1||||140-160
End of the Line|F|g4||||78-150
Faction Fiction|F|g4||||64.5-84
Family Feud|F|g1||||20-22
Fan the Flames|L|g1,e1|h1@late|||33-96
Fight Fire With Fire|L|g1||||37-81
Final Markdown|F|g4||||49-100
Fire and Brimstone|L|g1||||125-140
Fire Burn and Cauldron Bubble|F|g4||||170-180
Fire in the Belly|F|g3||||17-40
Fire Kills 99.9% of Bacteria|L|h1||||305-330
Fire Sale|L|h1||||10-12
Follow the Leader|F|h2|e1@late|||69-130
For Closure|F|g2||||16-42
Foul Play|F|g3||||120-140
Gay Frogs|F|g2||||23-34
Get Wrecked|F|g2||||84-96
Gym'll Fix It|F|g2||||52-52
Hair Today...|L|h1|h1@early|||93-93
Heat the Rich|F|g3||||40-69
Hide and Seek|F|g2||||33-33
High Time|F|g1||||10-11
Hire and Fire|F|g3||||57-73
Hold Fire|F|g1||||110-120
Holy Smokes|F|h1||||56.5-73
Home and Dry|F|g3||||49-89
Hostile Takeover|F|g3||||300-320
Hot Dinners|F|d1||||55-55
Hot Dog|F|g1||||30.5-34
Hot Gossip|F|g3||||62-104
Hot Off the Press|F|g1||||18-30
Hot on the Trail|L|g2||||390-460
Hot Profit|F|g3||||57.5-100
Hot Trend|F|g1|e2@early|||57-210
House Edge|F|g4||||135-220
House of Cards|L|h1|h2@early|||610-630
In Your Debt|L|h1||||33-46
Insert Coin to Continue|L|h2|h1@late|||120-120
It Cuts Both Ways|F|g2||||20.5-29
It's a Write Off|F|g1|f1?@late|||210-250
It's Not All White|F|h1|h1|||140-180
Landmark Decision|F|g5|f1?@late|||280-290
Last Lyft Home|F|g3||||52-97
Light Fingered|F|g3||||165-190
Like for Like|L|h1|h1@early|||95-110
Liquor on the Back Row|F|g2||||50-50
Local Concerns|F|g1||||10.5-44
Long Pig|L|g2||b2||130-150
Loud and Clear|L|g2||||195-210
Lover's Quarrel|F|g2||||20-39
Low Rent|F|g1|e2@early|||41-210
Make a Killing|L|k3||||340-480
Mallrats|F|g4|f1|||410-440
Marked for Salvation|F|g1,e1|h1@late|||80-110
Marx & Sparks|F|g3||||125-125
Medium Rare|L|d4||||330-330
Milk Milk, Lemonade|L|g1||||155-180
Naked Aggression|F|g2|f1|||31.5-31.5
Not a Leg to Stand on|F|g4||||125-220
Oh God, Yes|F|g2||||17.5-41
On Fire at the Box Office|F|h1||||10-33
Open House|L|g1||||50-64
Out in the Wash|F|g2||||235-260
Out with a Bang|L|g1||b1||35-42
Pest Control|L|h1||||16-19
Piggy in the Middle|F|g2||||104-110
Playing With Fire|L|g2||||210-240
Point of No Return|L|g3,t1||||90-160
Political Firestorm|F|g1||||11-40
Pyro for Pornos|F|g3||||65-102
Raising Hell|F|g3|f1@late|||170-170
Raze the Roof|L|h1||||54-55
Read the Room|F|g3||||125-150
Remote Possibility|F|g3||||93-102.5
Rest in Peace|F|g2||||20.5-30
Ring of Fire|L|h1|h1|||110-160
Risky Business|L|h1||||35-50
Rock the Boat|L|d1||||325-350
Searing Irony|F|g4||||250-280
Second Hand Smoke|F|g2|e2@early|||120-220
See No Evil|F|g5||||71-80
Set 'Em Straight|L|h1|h1@early|||310-350
Shaky Investment|F|h1,k1||||80-110
Shielded from the Truth|F|g1||||16-24
Short Shelf Life|F|g2||||395-440
Smoke on the Water|F|g1||||8.6-10
Smoke Out|F|g1|||Cannabis|21-23
Smoke Signals|F|d3||||110-120
Smoke Screen|F|g3|f1?@late|||535-550
Smoke Without Fire|L|g2||||200-220
Smoldering Resentment|F|g1||||10-17
Sofa King Cheap|L|h1|h1@early|||120-140
Spirit Level|F|g3||||280-330
Stick to the Script|L|h1|h2|||160-170
Stink to High Heaven|L|k1||||41-74
Strike While it's Hot|L|h1|h2@early|||265-300
Stroke of Fortune|F|g3|f1|||120-120
Supermarket Sweep|F|g5||||290-290
Swansong|L|h1||||27-51
Taking out the Trash|F|g2,k2|||Hard Drive|110-150
That Place Is History|F|g3||||120-120
The Ashes of Empire|L|g2||||175-200
The Bad Samaritan|F|g2|f1|||22-22
The Declaration of Inebrience|F|g2||||115-140
The Empyre Strikes Back|F|g3||||49-50
The Fat is in the Fire|F|g6|f3,o1@late|||300-340
The Fire Chief|F|g4||||140-150
The Fried Piper|L|h1||||270-320
The Grass Ain't Greener|F|g4||||60-91
The Male Gaze|F|g3||||110-120
The Midnight Oil|F|g4||||75-104
The Plane Truth|F|g2||||25-52
The Savage Beast|L|g1|f1@late|||170-190
The Smoking Gun|L|k5||||430-490
The Waiting Game|L|g1||||100-130
Third-Degree Burn|F|g2||||29-58
To the Manor Scorned|L|g4||||75.5-100
Totally Armless|F|k2|h1@late|||35-86
Turn up the Heat|F|g2|||Compass|76-76
Twisted Firestarter|F|g2||||23-33
Uber Heats|F|g2||||40-54
Under the Table|F|g1|f1@24s|||400-430
Unpopular Mechanics|F|g1||||8.6-10
Unspilled Beans|L|h1|h2@early|||220-220
Visions of the Savory|F|g4|||Family Photo|110-120
Waist Not, Want Not|F|g5||||210-260
Wedded to the Lie|F|g3||||69-102
Wet Behind the Ears|L|k1||||200-250
Where There's a Will|F|g5||||52-110
Whiskey Business|L|e2|e1@late|||90-100
Wired for War|F|g8||||480-490
Womb With a View|F|g3||||78.5-90
Workplace Burnout|F|g3||||73-82
A Bitter Taste|F|g2||||40-55
Blown to High Heaven|F|o1||||16-94
Roast Beef|F|d2|d5@late|||140-140
Stop, Drop, and Lol|F|k2,t2|n1@late|||320-320
Shit Happens|F|g2||||23-23
Doxing Clever|F|g3,t1,g2||||140-190
Plane and Simple|F|e1,n2|e2@late|||180-180
The Bolted Horse|F|o3|o1@late|||90-90
Sky High Prices|F|g4,n1||||59-59
`.trim().split('\n').map((l) => { const [name, ign, place, stoke, damp, ev, pay] = l.split('|'); const [lo, hi] = pay.split('-').map((x) => +x * 1000); return [name.toLowerCase(), { ign, place, stoke, damp, ev, lo, hi }]; }));
const R_ITEM = { g: 'Gasoline', d: 'Diesel', k: 'Kerosene', n: 'Nitrate', m: 'Magnesium', t: 'Thermite', o: 'Oxygen', e: 'Methane', h: 'Hydrogen', f: 'Flamer', l: 'Lighter', b: 'Blanket' };
const rItems = (str) => str.split(',').map((x) => { const m = /^([a-z])(\d+)(\?)?$/.exec(x); return m ? m[2] + '× ' + R_ITEM[m[1]] + (m[3] ? ' (optional)' : '') : x; }).join(' + ');
function rStoke(st) {
  if (!st) return '';
  const [items, when] = st.split('@');
  return 'Stoke ' + rItems(items) + (when ? (/^\d/.test(when) ? ' at ' : ' ') + when : '');
}
function arsonRecipe(story) {
  const r = ARSON_RECIPES.get(String(story || '').trim().toLowerCase());
  if (!r) return null;
  const lines = [];
  if (r.ev) lines.push('Plant ' + r.ev);
  lines.push(rItems(r.place) + ' · ' + (r.ign === 'L' ? 'Lighter' : 'Flamer'));
  if (r.stoke) lines.push(rStoke(r.stoke));
  if (r.damp) lines.push('Dampen ' + rItems(r.damp));
  return { lines, stoke: rStoke(r.stoke), damp: r.damp ? 'Dampen ' + rItems(r.damp) : '', ppn: arsonProfit(r), ev: r.ev, raw: r };
}
// Profit per nerve for a recipe: (average payout - cost of what gets used up) / nerve.
// Nerve: breach 3 + ignite 5 + collect 2, then 5 for each thing planted, placed, stoked or dampened.
// Prices are Torn's market values from the API (torn -> items, Public key, once a day). Tools aren't used up.
const R_FULL = { g: 'Gasoline', d: 'Diesel', k: 'Kerosene', n: 'Potassium Nitrate', m: 'Magnesium Shavings', t: 'Thermite', o: 'Oxygen Tank', e: 'Methane Tank', h: 'Hydrogen Tank' };
let prices = GM_getValue('arsonPrices', null), priceAt = 0;   // { at, p: { 'item name': market value } }
async function loadPrices() {
  if ((prices && Date.now() - (prices.at || 0) < 86400000) || Date.now() - priceAt < 600000) return;
  priceAt = Date.now();
  try {
    const j = await tucc.api('/v2/torn/items', {}, { ttl: 86400 });
    const p = {};
    for (const it of (j && j.items) || []) { const v = it && ((it.value && it.value.market_price) || it.market_value); if (it && it.name && v) p[String(it.name).toLowerCase()] = Number(v); }
    if (Object.keys(p).length) { prices = { at: Date.now(), p }; GM_setValue('arsonPrices', prices); schedule(); }
  } catch (e) { /* no key or API trouble: profit shows without fuel costs */ }
}
// Lean estimate: 1 Gasoline, and the low end of the payout range (a smaller burn pays less).
function arsonLean(r) { return arsonProfit({ place: 'g1', stoke: '', damp: '', ev: r.ev, lo: r.lo, hi: r.lo, est: true }); }
function arsonProfit(r) {
  let acts = 0, cost = 0, priced = !!prices;
  const use = (str) => { for (const x of str.split(',')) { const m = /^([a-z])(\d+)(\?)?$/.exec(x); if (!m || m[3]) continue; acts += +m[2]; const nm = R_FULL[m[1]]; if (nm) { const v = prices && prices.p[nm.toLowerCase()]; if (v) cost += v * +m[2]; else priced = false; } } };
  use(r.place); if (r.stoke) use(r.stoke.split('@')[0]); if (r.damp) use(r.damp);
  if (r.ev) { acts += 1; const v = prices && prices.p[r.ev.toLowerCase()]; if (v) cost += v; else priced = false; }
  const nerve = 10 + 5 * acts, v = ((r.lo + r.hi) / 2 - cost) / nerve;
  const k = Math.abs(v) >= 1000 ? (v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(Math.round(v));
  return { v, text: (priced && !r.est ? '' : '~') + '$' + k + '/N', nerve };
}
const btnOff = (b) => b.disabled || b.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(b.className));
function arsonFire(row, max) {
  const fm = row.querySelector('[class*="fireMeter"]'), lab = fm ? fm.getAttribute('aria-label') || '' : '';
  const hot = ((/(yellow|orange|red)/i.exec(lab) || [])[1] || '').toLowerCase();
  // Alight if the meter names an intensity, or Torn's own row says so: damage on the meter, or a Stoke / Dampen button.
  const dmg = parseInt(((row.querySelector('[class*="percentInFront"]') || {}).textContent || '').replace(/[^\d]/g, ''), 10) || 0;
  const acting = [...row.querySelectorAll('button')].some((b) => /^\s*(stoke|dampen)\b/i.test(b.textContent || b.getAttribute('aria-label') || ''));
  if (max != null && dmg > max) return { c: 'r', text: 'Over ' + max + '%', done: true };
  const col = [...row.querySelectorAll('button')].find((b) => /^\s*collect\b/i.test(b.textContent || b.getAttribute('aria-label') || ''));
  if (col && !btnOff(col)) return { c: 'g', text: 'Collect', done: true };
  if (!hot && !dmg && !acting) return null;
  const fl = row.querySelector('[class*="flame"]'), mo = /momentum(\d+)/.exec(fl ? String(fl.className) : '');
  const rs = (row.querySelector('[class*="responderStatus"]') || { getAttribute: () => '' }).getAttribute('aria-label') || '';
  const crew = +((/speed (\d+) of 5/i.exec(rs) || [])[1] || 0), here = /arriv|on scene/i.test(rs);
  if (hot === 'red') return { c: 'r', text: 'Wait' };
  if (here || crew >= 4) return { c: 'r', text: 'Leave it' };
  if (mo && +mo[1] >= 3) return { c: 'a', text: 'Wait' };
  return { c: 'g', text: col ? 'Let it burn' : 'Safe to stoke' };   // Collect greyed out: nothing to press yet
}
// Tags sit in the empty space to the right of the job name. Where the name leaves no room
// (narrow screens), they go on the picture instead.
function textRight(el, skip) {   // right edge of the text itself, not of the boxes around it
  let right = 0;
  const rg = document.createRange();
  const visit = (n) => {
    if (n === skip || (n.classList && (n.classList.contains('tcd-tag') || n.classList.contains('tcd-life')))) return;
    if (n.nodeType === 3) { if (!n.textContent.trim()) return; rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width) right = Math.max(right, r.right); }
    else if (n.nodeType === 1) for (const c of n.childNodes) visit(c);
  };
  for (const ch of el.childNodes || el.children) visit(ch);
  return right;
}
// Is something drawn at this point of the row? (Our own tags let clicks through, so they're never hit.)
function solidAt(x, y, row) {
  const e = document.elementFromPoint(x, y);
  if (!e || e === row || !row.contains(e)) return !e ? false : !row.contains(e);
  if (e.closest('button, a, input, select, img, svg, canvas, [role="button"], [role="img"]')) return true;
  const lab = e.closest('[aria-label]');
  if (lab && lab !== row && row.contains(lab) && lab.getBoundingClientRect().width < row.getBoundingClientRect().width * 0.8) return true;
  const cs = getComputedStyle(e);
  if (cs.backgroundImage && cs.backgroundImage !== 'none' && e.getBoundingClientRect().width < row.getBoundingClientRect().width * 0.8) return true;
  const rg = document.createRange();
  for (const n of e.childNodes) { if (n.nodeType !== 3 || !n.textContent.trim()) continue; rg.selectNode(n); for (const r of rg.getClientRects()) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return true; }
  return false;
}
function tagRow(row, cls, res, anchor, box) {   // box: the section the tag must stay inside, when the caller knows it
  const side = box || anchor || row.querySelector('[class*="titleSection"]');
  let tag = row.querySelector('.' + cls);
  if (!res) { if (tag) tag.remove(); return; }
  if (!tag) { tag = document.createElement('span'); tag.className = 'tcd-tag ' + cls; }
  const html = esc(res.text) + (res.plan ? res.plan.split('\n').map((l) => '<b>' + esc(l) + '</b>').join('') : '');
  if (tag._h !== html) { tag._h = html; tag._k = ''; tag.innerHTML = html; }
  tag.dataset.c = res.c;
  if (!tag.parentElement) { tag.classList.add('tcd-wait'); row.appendChild(tag); }
  if (getComputedStyle(row).position === 'static' && !row.classList.contains('tcd-rel')) row.classList.add('tcd-rel');
  // Beside the name: find the empty stretch between the end of the name and the next thing actually drawn
  // in the row (text, a picture, an icon, a button), by looking at what is on screen there.
  const rr = row.getBoundingClientRect();
  const inBox = side && side !== row && (!!box || /titleSection|flexGrow/.test(String(side.className)));
  if (!inBox && (rr.bottom < 0 || rr.top > window.innerHeight || !rr.width)) return;   // off screen: placed when it scrolls into view
  const name = (box && anchor) || (side && (side.querySelector('[class*="titleAndScenario"]') || side));
  const key = html + '|' + Math.round(rr.width) + '|' + Math.round(rr.left) + '|' + (name ? Math.round(name.getBoundingClientRect().right) : 0) + '|' + row.childElementCount;
  if (tag._k === key && tag.parentElement && !tag.classList.contains('tcd-wait')) return;
  tag._k = key;
  // A title box (Torn's own "titleSection", the stretchy box that holds the name): the tag always lives inside
  // it, at its right edge, and wraps to the room the name leaves. It never moves out onto other parts of the row.
  if (inBox) {
    const sr = side.getBoundingClientRect();
    const tr0 = name === side ? textRight(side, tag) : textRight({ children: [name] }, tag);
    const room0 = Math.floor(sr.right - 6 - Math.max(tr0, sr.left) - 8);
    // No room beside the name (narrow screens): the short version goes underneath it instead.
    const low = !!res.short && room0 < 84, want = low ? esc(res.short) : html;
    if (tag.innerHTML !== want) tag.innerHTML = want;
    tag.classList.toggle('tcd-low', low);
    const mw0 = Math.max(64, Math.min(room0, 170)) + 'px';
    if (tag.style.maxWidth !== mw0) tag.style.maxWidth = mw0;
    if (tag.style.right !== '6px') tag.style.right = '6px';
    tag.classList.add('tcd-side');
    tag.classList.remove('tcd-wait');
    if (getComputedStyle(side).position === 'static' && !side.classList.contains('tcd-rel')) side.classList.add('tcd-rel');
    if (tag.parentElement !== side) side.appendChild(tag);
    return;
  }
  let span = 0, endX = 0;
  if (name) {
    const tr = name === side ? textRight(side, tag) : textRight({ children: [name] }, tag);
    if (tr) {
      endX = rr.right;
      for (const y of [rr.top + rr.height / 2, rr.top + rr.height * 0.25, rr.top + rr.height * 0.75]) {
        if (y < 0 || y > window.innerHeight) continue;
        for (let x = tr + 8; x < endX; x += 6) { if (solidAt(x, y, row)) { endX = x; break; } }
      }
      span = Math.floor(endX - 6 - (tr + 8));
    }
  }
  const fits = span >= 70;
  const mw = fits ? Math.min(span, 150) + 'px' : '', rt = fits ? Math.round(rr.right - endX + 6) + 'px' : '';
  if (tag.style.maxWidth !== mw) tag.style.maxWidth = mw;
  if (tag.style.right !== rt) tag.style.right = rt;
  tag.classList.toggle('tcd-side', fits);
  tag.classList.remove('tcd-wait');
  if (tag.parentElement !== row) row.appendChild(tag);
}
function markArson(root) {
  readOwned(root);
  if (S.arsonPpn) loadPrices();
  const used = new Set();
  for (const row of rowsIn(root)) {
    const txt = row.textContent || '';
    let job = null;
    for (const j of arsonJobs) if (!used.has(j) && txt.includes(j.title) && (!j.story || txt.includes(j.story)) && (!job || j.title.length + j.story.length > job.title.length + job.story.length)) job = j;
    if (job) used.add(job);
    else {   // crime data not seen yet: read the row itself
      const head = row.querySelector('[class*="titleAndScenario"]');
      if (!head) continue;
      const sc = head.querySelector('[class*="scenario"]');
      const title = [...head.childNodes].filter((n) => n !== sc && !(n.classList && n.classList.contains('tcd-tag'))).map((n) => n.textContent).join('').trim();
      job = { title, story: sc ? sc.textContent.trim() : '', areas: parseInt((/slots(\d+)/.exec(String((row.querySelector('[class*="fireMeter"]') || {}).className || '')) || [])[1], 10) || 1,
        reqs: [...row.querySelectorAll('[class*="requestIcon"][aria-label]')].map((e) => e.getAttribute('aria-label')) };
    }
    const rec = arsonRecipe(job.story), fire = arsonFire(row, arsonReqs(job.reqs).max);
    let res;
    if (fire && !fire.done && fire.c === 'g' && !(rec && (rec.stoke || rec.damp))) fire.text = 'Let it burn';
    if (fire && fire.done) res = { c: fire.c, text: fire.text, plan: '' };
    else if (fire) res = { c: fire.c, text: fire.text, plan: rec ? [rec.stoke, rec.damp].filter(Boolean).join('\n') : '' };
    else {
      res = arsonJob(job.title, job.areas, job.reqs);
      // Lean: a job with no burn target, fuel rule or stoke step needs just 1 fuel. Max payout: the tested recipe.
      // Only on jobs with no condition (motives and planted evidence are fine); anything else gets the tested recipe.
      const lean = S.arsonMode !== 'max' && rec && res.simple && !arsonConditions(job.reqs).some((x) => !/evidence/i.test(x)) && !rec.stoke && !rec.damp;
      if (lean) { if (rec.ev) res.plan = 'Plant ' + rec.ev + '\n' + res.plan.replace(/^Plant, /, ''); if (S.arsonPpn) res.text += ' · ' + arsonLean(rec.raw).text; }
      else if (rec) { res.plan = rec.lines.join('\n'); if (S.arsonPpn) res.text += ' · ' + rec.ppn.text; }
    }
    tagRow(row, 'tcd-ar', res);
  }
}

/* ---------------- hustling ----------------
 * Each audience member's bar reads "Audience member 1 of 2, attention 7 suspicion 0 wealth 4 out of 12".
 * Lose to build attention, win to cash it in, win them out once suspicion is high (Hustling guides). */
function markCollect(root) {
  for (const b of root.querySelectorAll('button')) {
    const t = (b.getAttribute('aria-label') || b.textContent || '').trim();
    const want = /^collect\b/i.test(t) && !/no money/i.test(t) && !b.disabled;
    const host = b.parentElement;
    if (!host) continue;
    let tag = host.querySelector(':scope > .tcd-co');
    if (!want) { if (tag) tag.remove(); continue; }
    if (!host.classList.contains('tcd-rel') && getComputedStyle(host).position === 'static') host.classList.add('tcd-rel');
    if (!tag) { tag = document.createElement('span'); tag.className = 'tcd-tag tcd-hu tcd-co'; tag.dataset.c = 'g'; tag.textContent = 'Collect'; host.appendChild(tag); }
  }
}
function markHustling(root) {
  markCollect(root);
  const els = [...root.querySelectorAll('[aria-label]')].filter((e) => /audience member \d+ of \d+/i.test(e.getAttribute('aria-label')));
  const mem = els.map((el) => {
    const l = el.getAttribute('aria-label'), n = (re) => { const m = re.exec(l); return m ? +m[1] : 0; };
    const heart = /favou?rite|heart/i.test(l) || !!el.querySelector('[class*="heart" i], [aria-label*="favourite" i], [aria-label*="favorite" i], [aria-label*="heart" i]');
    return { el, att: n(/attention\s+(\d+)/i), sus: n(/suspicion\s+(\d+)/i), heart };
  });
  if (!mem.length) { root.querySelectorAll('.tcd-hu').forEach((t) => t.remove()); return; }
  const heart = mem.find((m) => m.heart), top = heart || mem.reduce((a, b) => (b.att > a.att ? b : a));
  const h = heart ? '❤ ' : '';
  let res;
  if (S.huAim === 'skill') {
    // Skill per nerve (Hustling guide): Win 225% for 2 nerve is the best; Lose 150%; Demo and Hype 100%;
    // Gather 150% for 4 nerve is the worst. So win as often as the audience allows, and keep them from
    // leaving (a new audience costs gathers): lose when they cool off or grow suspicious.
    if (top.sus >= 50) res = { c: 'a', text: h + 'Lose · keep them' };
    else if (top.att >= 40) res = { c: 'g', text: h + 'Win' };
    else res = { c: 'a', text: h + 'Lose' };
  } else if (top.sus >= (heart ? 85 : 60)) res = { c: 'r', text: 'Win' };
  else if (heart) res = top.att < 95 ? { c: 'a', text: '❤ Lose' } : { c: 'g', text: '❤ Win' };
  else res = top.att < 60 ? { c: 'a', text: 'Lose' } : { c: 'g', text: 'Win' };
  for (const m of mem) {
    const host = m.el;
    if (!host.classList.contains('tcd-rel') && getComputedStyle(host).position === 'static') host.classList.add('tcd-rel');
    let tag = host.querySelector(':scope > .tcd-hu');
    if (m !== top) { if (tag) tag.remove(); continue; }
    if (!tag) { tag = document.createElement('span'); tag.className = 'tcd-tag tcd-hu'; host.appendChild(tag); }
    if (tag.textContent !== res.text) tag.textContent = res.text;
    tag.dataset.c = res.c;
  }
}

/* ---------------- scamming ----------------
 * The solver and its store below are from Crime Morale by tobytorn (MIT, v1.4.15), unchanged apart from
 * storage calls and building the lookup tables once per solver instead of on every read. It reads the scam data Torn's page loads (each target's 50-cell bar, cursor, rounds,
 * suspicion and mark) and works out the best response several moves ahead. TUCC only shows the answer:
 * an outline on the response to press and a short tag. It never presses anything. */
class ScammingSolver {
  get BASE_ACTION_COST() {
    return this.algo === 'meritGrift' ? 0.001 : 0.02;
  }
  get FAILURE_COST_MAP() {
    return this.algo === 'merit' || this.algo === 'meritGrift'
      ? {
          1: 0,
          20: 0,
          40: 0,
          60: 0,
          80: 0,
        }
      : {
          1: 1,
          20: 1,
          40: 1,
          60: 0.5,
          80: 0.33,
        };
  }
  get CONCERN_SUCCESS_RATE_MAP() {
    return {
      'young adult': 0.55,
      'middle-aged': 0.5,
      senior: 0.45,
      professional: 0.4,
      affluent: 0.35,
      '': 0.5,
    };
  }
  get CELL_VALUE_MAP() {
    return this.algo === 'merit'
      ? {
          low: 2,
          medium: 2,
          high: 2,
          fail: -20,
        }
      : this.algo === 'meritGrift'
      ? {
          low: 0,
          medium: 1,
          high: 1,
          fail: 0,
        }
      : {
          low: 0.5,
          medium: 1.5,
          high: 2.5,
          fail: -20, // The penalty should be -10. I add a bit to it for demoralization and chain bonus lost.
        };
  }
  get SAFE_CELL_SET() {
    return new Set(['neutral', 'low', 'medium', 'high', 'temptation']);
  }
  get DISPLACEMENT() {
    // prettier-ignore
    return {
      1: {
        strong: [[10, 19], [15, 29], [18, 35], [21, 39], [22, 42], [23, 44]],
        soft: [[3, 7], [5, 11], [6, 13], [6, 14], [7, 15], [7, 16]],
        back: [[-4, -2], [-6, -3], [-7, -4], [-8, -4], [-9, -4], [-9, -5]],
      },
      20: {
        strong: [[8, 15], [12, 23], [15, 28], [16, 31], [18, 33], [18, 35]],
        soft: [[3, 7], [5, 11], [6, 13], [6, 14], [7, 15], [7, 16]],
        back: [[-4, -2], [-6, -3], [-7, -4], [-8, -4], [-9, -4], [-9, -5]],
      },
      40: {
        strong: [[7, 13], [11, 20], [13, 24], [14, 27], [15, 29], [16, 30]],
        soft: [[3, 6], [5, 9], [6, 11], [6, 12], [7, 13], [7, 14]],
        back: [[-4, -2], [-6, -3], [-7, -4], [-8, -4], [-9, -4], [-9, -5]],
      },
      60: {
        strong: [[6, 11], [9, 17], [11, 20], [12, 23], [13, 24], [14, 25]],
        soft: [[2, 4], [3, 6], [4, 7], [4, 8], [4, 9], [5, 9]],
        back: [[-4, -2], [-6, -3], [-7, -4], [-8, -4], [-9, -4], [-9, -5]],
      },
      80: {
        strong: [[5, 9], [8, 14], [9, 17], [10, 19], [11, 20], [12, 21]],
        soft: [[2, 3], [3, 5], [4, 6], [4, 6], [4, 7], [5, 7]],
        back: [[-3, -2], [-5, -3], [-6, -4], [-6, -4], [-7, -4], [-7, -5]],
      },
    };
  }
  get MERIT_MASK_MAP() {
    return {
      temptation: 1n << 50n,
      sensitivity: 1n << 51n,
      hesitation: 1n << 52n,
      concern: 1n << 53n,
    };
  }
  get MERIT_REQUIREMENT_MASK() {
    return 0xfn << 50n;
  }

  /**
   * @param {'exp' | 'merit' | 'meritGrift'} algo
   * @param {('neutral' | 'low' | 'medium' | 'high' | 'temptation' | 'sensitivity' | 'hesitation' | 'concern' | 'fail')[]} bar
   * @param {1 | 20 | 40 | 60 | 80} targetLevel
   * @param {number} round
   * @param {number} suspicion
   * @param {'young adult' | 'middle-aged' | 'senior' | 'professional' | 'affluent' | ''} mark
   */
  constructor(algo, bar, targetLevel, round, suspicion, mark) {
    this.algo = algo;
    for (const k of ['BASE_ACTION_COST', 'FAILURE_COST_MAP', 'CONCERN_SUCCESS_RATE_MAP', 'CELL_VALUE_MAP', 'SAFE_CELL_SET', 'DISPLACEMENT', 'MERIT_MASK_MAP', 'MERIT_REQUIREMENT_MASK']) Object.defineProperty(this, k, { value: this[k] });
    this.bar = bar;
    this.targetLevel = targetLevel;
    this.failureCost = this.FAILURE_COST_MAP[this.targetLevel];
    this.initialRound = round;
    this.initialSuspicion = suspicion;
    this.mark = mark;

    this.driftArrayMap = new Map(); // (resolvingBitmap) => number[50]
    this.dp = new Map(); // (resolvingBitmap | round) => {value: number, action: string, multi: number}[50]

    this.resolvingMasks = new Array(50);
    for (let pip = 0; pip < 50; pip++) {
      if (this.resolvingMasks[pip]) {
        continue;
      }
      if (this.bar[pip] !== 'hesitation' && this.bar[pip] !== 'concern') {
        this.resolvingMasks[pip] = 0n;
        continue;
      }
      let mask = this.algo === 'merit' ? this.MERIT_MASK_MAP[this.bar[pip]] : 0n;
      for (let endPip = pip; endPip < 50 && this.bar[endPip] === this.bar[pip]; endPip++) {
        mask += 1n << BigInt(endPip);
      }
      for (let endPip = pip; endPip < 50 && this.bar[endPip] === this.bar[pip]; endPip++) {
        this.resolvingMasks[endPip] = mask;
      }
    }
  }

  /**
   * @param {number} driftBitmap 1 for temptation triggered, 2 for sensitivity triggered
   */
  solve(round, pip, resolvingBitmap, multiplierUsed, driftBitmap) {
    if (this.algo === 'merit') {
      for (let pip = 0; pip < 50; pip++) {
        if (this._isResolved(pip, resolvingBitmap)) {
          resolvingBitmap |= this.MERIT_MASK_MAP[this.bar[pip]] ?? 0n;
        }
      }
      resolvingBitmap |= BigInt(driftBitmap) << 50n;
    }
    const result = this._visit(round - multiplierUsed, resolvingBitmap, multiplierUsed, pip);
    return result[pip];
  }

  /**
   * @param {number} round
   * @param {bigint} resolvingBitmap
   * @param {number} minMulti
   * @param {number | undefined} singlePip
   */
  _visit(round, resolvingBitmap, minMulti, singlePip = undefined) {
    const dpKey = BigInt(round) | (resolvingBitmap << 6n);
    // Cached solutions do not respect `minMulti`.
    if (minMulti === 0) {
      const visited = this.dp.get(dpKey);
      if (visited) {
        return visited;
      }
    }
    const result = new Array(50);
    this.dp.set(dpKey, result);
    if (this._estimateSuspicion(round) >= 50) {
      for (let pip = 0; pip < 50; pip++) {
        result[pip] = this._getCellResult(pip, resolvingBitmap);
      }
      return result;
    }
    const driftArray = this._getDriftArray(resolvingBitmap);
    const [pipBegin, pipEnd] = singlePip !== undefined ? [singlePip, singlePip + 1] : [0, 50];
    for (let pip = pipBegin; pip < pipEnd; pip++) {
      const best = this._getCellResult(pip, resolvingBitmap);
      if (this.bar[pip] === 'fail') {
        result[pip] = best;
        continue;
      }
      if (!this._isResolved(pip, resolvingBitmap)) {
        if (this.bar[pip] === 'hesitation') {
          const resolvedResult = this._visit(round, resolvingBitmap | this.resolvingMasks[pip], 0);
          result[pip] = resolvedResult[pip];
          continue;
        }
        if (this.bar[pip] === 'concern') {
          const resolvedResult = this._visit(round + 1, resolvingBitmap | this.resolvingMasks[pip], 0);
          const unresolvedResult = this._visit(round + 1, resolvingBitmap, 0);
          const concernSuccessRate = this.CONCERN_SUCCESS_RATE_MAP[this.mark] ?? this.CONCERN_SUCCESS_RATE_MAP[''];
          const value =
            resolvedResult[pip].value * concernSuccessRate +
            (unresolvedResult[pip].value - this.failureCost) * (1 - concernSuccessRate) -
            this.BASE_ACTION_COST;
          result[pip] = {
            value: Math.max(0, value),
            action: value > 0 ? 'resolve' : 'abandon',
            multi: 0,
          };
          continue;
        }
      }
      for (let multi = minMulti; multi <= 5; multi++) {
        const suspicionAfterMulti = this._estimateSuspicion(round + multi);
        const nextRoundResult = this._visit(round + multi + 1, resolvingBitmap, 0);
        const feasibleActions = pip > 0 ? ['strong', 'soft', 'back'] : ['strong', 'soft'];
        for (const action of feasibleActions) {
          const displacementArray = this.DISPLACEMENT[this.targetLevel.toString()]?.[action]?.[multi];
          if (!displacementArray) {
            continue;
          }
          const [minDisplacement, maxDisplacement] = displacementArray;
          let totalValue = 0;
          for (let disp = minDisplacement; disp <= maxDisplacement; disp++) {
            const landingPip = Math.max(Math.min(pip + disp, 49), 0);
            const newPip = driftArray[landingPip];
            if (landingPip < suspicionAfterMulti || newPip < suspicionAfterMulti) {
              totalValue += this.CELL_VALUE_MAP.fail;
            } else {
              if (!this.SAFE_CELL_SET.has(this.bar[landingPip]) && !this._isResolved(landingPip, resolvingBitmap)) {
                totalValue -= this.failureCost;
              }
              totalValue -= this.BASE_ACTION_COST;
              const landingResult =
                this.algo === 'merit' && newPip !== landingPip
                  ? this._visit(round + multi + 1, resolvingBitmap | this.MERIT_MASK_MAP[this.bar[landingPip]], 0)
                  : nextRoundResult;
              totalValue += landingResult[newPip].value;
            }
          }
          const avgValue = totalValue / (maxDisplacement - minDisplacement + 1) - this.BASE_ACTION_COST * multi;
          if (avgValue > best.value) {
            best.value = avgValue;
            best.action = action;
            best.multi = multi;
          }
        }
      }
      result[pip] = best;
    }
    return result;
  }

  _getDriftArray(resolvingBitmap) {
    const cached = this.driftArrayMap.get(resolvingBitmap);
    if (cached) {
      return cached;
    }
    const driftArray = new Array(50);
    this.driftArrayMap.set(resolvingBitmap, driftArray);
    for (let pip = 0; pip < 50; pip++) {
      let newPip = pip;
      switch (this.bar[pip]) {
        case 'temptation':
          while (
            newPip + 1 < 50 &&
            (!this.SAFE_CELL_SET.has(this.bar[newPip]) || this.bar[newPip] === 'temptation') &&
            !this._isResolved(newPip, resolvingBitmap)
          ) {
            newPip++;
          }
          break;
        case 'sensitivity':
          while (newPip > 0 && this.bar[newPip] !== 'neutral' && !this._isResolved(newPip, resolvingBitmap)) {
            newPip--;
          }
          break;
      }
      driftArray[pip] = newPip;
    }
    return driftArray;
  }

  _getCellResult(pip, resolvingBitmap) {
    let value = this.CELL_VALUE_MAP[this.bar[pip]] ?? 0;
    if (this.algo === 'merit' && (resolvingBitmap & this.MERIT_REQUIREMENT_MASK) !== this.MERIT_REQUIREMENT_MASK) {
      value = Math.min(value, 0);
    }
    const action = this.bar[pip] === 'fail' ? 'fail' : value > 0 ? 'capitalize' : 'abandon';
    return { value, action, multi: 0 };
  }

  _estimateSuspicion(round) {
    if (round <= this.initialRound) {
      return this.initialSuspicion;
    }
    const predefined = [0, 0, 0, 0, 2, 5, 8, 11, 16, 23, 34, 50][round] ?? 50;
    const current = Math.floor(this.initialSuspicion * 1.5 ** (round - this.initialRound));
    return Math.max(predefined, current);
  }

  _isResolved(pip, resolvingBitmap) {
    return ((1n << BigInt(pip)) & resolvingBitmap) !== 0n;
  }
}

class ScammingStore {
  get TARGET_LEVEL_MAP() {
    return {
      'delivery scam': 1,
      'family scam': 1,
      'prize scam': 1,
      'charity scam': 20,
      'tech support scam': 20,
      'vacation scam': 40,
      'tax scam': 40,
      'advance-fee scam': 60,
      'job scam': 60,
      'romance scam': 80,
      'investment scam': 80,
    };
  }
  get SPAM_ID_MAP() {
    return {
      295: 'delivery',
      293: 'family',
      291: 'prize',
      297: 'charity',
      299: 'tech support',
      301: 'vacation',
      303: 'tax',
      305: 'advance-fee',
      307: 'job',
      309: 'romance',
      311: 'investment',
    };
  }
  constructor() {
    this.data = GM_getValue('scamming', {});
    this.data.targets = this.data.targets ?? {};
    this.data.farms = this.data.farms ?? {};
    this.data.spams = this.data.spams ?? {};
    this.data.defaultAlgo = this.data.defaultAlgo ?? 'exp';
    this.data.algoNotice = this.data.algoNotice ?? {};
    this.unsyncedSet = new Set(Object.keys(this.data.targets));
    this.solvers = {};
    this.lastSolutions = {};
    this.cash = undefined;
  }

  update(data) {
    this._updateTargets(data.DB?.crimesByType?.targets);
    this._updateFarms(data.DB?.additionalInfo?.currentOngoing);
    this._updateSpams(data.DB?.currentUserStats?.crimesByIDAttempts, data.DB?.crimesByType?.methods);
    this.cash = data.DB?.user?.money;
    this._save();
  }

  setDefaultAlgo(algo) {
    this.data.defaultAlgo = algo;
    this._save();
  }

  changeAlgo(target) {
    target.algos.push(target.algos.shift());
    target.solution = null;
    this._solve(target);
    this._save();
  }

  setAlgoNoticeRead(algo) {
    this.data.algoNotice[algo] = true;
    this._save();
  }

  _save() {
    GM_setValue('scamming', this.data);
  }

  _updateTargets(targets) {
    if (!targets) {
      return;
    }
    for (const target of targets) {
      const stored = this.data.targets[target.subID];
      if (stored && !target.new && target.bar) {
        stored.driftBitmap = stored.driftBitmap ?? 0; // data migration for v1.4.6
        stored.turns = stored.turns ?? target.turns ?? 0; // data migration for v1.4.10
        stored.mark = (target.target ?? '').toLowerCase();
        let updated = false;
        if (
          stored.multiplierUsed !== target.multiplierUsed ||
          stored.pip !== target.pip ||
          stored.turns !== (target.turns ?? 0)
        ) {
          stored.multiplierUsed = target.multiplierUsed;
          stored.pip = target.pip;
          stored.turns = target.turns ?? 0;
          stored.expire = target.expire;
          updated = true;
        }
        if (updated && this.unsyncedSet.has(stored.id)) {
          stored.unsynced = true; // replied on another device
        }
        this.unsyncedSet.delete(stored.id);
        if (stored.bar) {
          for (let pip = 0; pip < 50; pip++) {
            if (target.bar[pip] === stored.bar[pip]) {
              continue;
            }
            if (target.bar[pip] === 'fail' && stored.suspicion <= pip) {
              stored.suspicion = pip + 1;
              updated = true;
            }
            if (target.bar[pip] === 'neutral' && (BigInt(stored.resolvingBitmap) & (1n << BigInt(pip))) === 0n) {
              stored.resolvingBitmap = (BigInt(stored.resolvingBitmap) | (1n << BigInt(pip))).toString();
              updated = true;
            }
          }
          if (target.firstPip) {
            if (stored.bar[target.firstPip] === 'temptation') {
              stored.driftBitmap |= 1;
            }
            if (stored.bar[target.firstPip] === 'sensitivity') {
              stored.driftBitmap |= 2;
            }
          }
        }
        if (updated) {
          // Round is not accurate for concern and hesitation.
          stored.round = stored.unsynced ? this._estimateRound(target) : stored.round + 1;
        }
        if (!stored.bar) {
          stored.bar = target.bar;
          updated = true;
        }
        if (updated || !stored.solution) {
          this._solve(stored);
        }
      } else {
        const multiplierUsed = target.multiplierUsed ?? 0;
        const pip = target.pip ?? 0;
        const round = multiplierUsed === 0 && pip === 0 ? 0 : Math.max(1, multiplierUsed);
        const stored = {
          id: target.subID,
          email: target.email,
          level: this.TARGET_LEVEL_MAP[target.scamMethod.toLowerCase()] ?? 999,
          mark: '',
          round,
          turns: target.turns ?? 0,
          multiplierUsed,
          pip,
          expire: target.expire,
          bar: target.bar ?? null,
          suspicion: 0,
          resolvingBitmap: '0',
          driftBitmap: 0,
          algos: null,
          solution: null,
          unsynced: round > 0,
        };
        this.data.targets[target.subID] = stored;
        this._solve(stored);
      }
    }
    const now = Math.floor(Date.now() / 1000);
    for (const target of Object.values(this.data.targets)) {
      if (target.expire < now) {
        delete this.data.targets[target.id];
      }
    }
  }

  _updateFarms(currentOngoing) {
    if (typeof currentOngoing !== 'object' || !(currentOngoing.length > 0)) {
      return;
    }
    for (const item of currentOngoing) {
      if (!item.type) {
        continue;
      }
      this.data.farms[item.type] = { expire: item.timeEnded };
    }
  }

  _updateSpams(crimesByIDAttempts, methods) {
    if (!crimesByIDAttempts || !methods) {
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    for (const [id, count] of Object.entries(crimesByIDAttempts)) {
      const type = this.SPAM_ID_MAP[id];
      const method = methods.find((x) => String(x.crimeID) === id);
      if (!type || !method) {
        continue;
      }
      const stored = this.data.spams[id];
      if (stored) {
        if (count !== stored.count) {
          stored.count = count;
          stored.accurate = now - stored.ts < 3600;
          stored.since = now;
        }
        stored.ts = now;
        stored.depreciation = method.depreciation;
      } else {
        this.data.spams[id] = {
          count,
          accurate: false,
          since: null,
          ts: now,
          depreciation: method.depreciation,
        };
      }
    }
  }

  _solve(target) {
    if (!target.bar) {
      return;
    }
    this.lastSolutions[target.id] = target.solution;
    let solver = this.solvers[target.id];
    if (!solver || solver.algo !== target.algos?.[0] || target.suspicion > 0) {
      if (!target.algos) {
        target.algos = ['exp'];
        if (this._isDecepticonFeasible(target)) {
          target.algos.push('merit');
        }
        if (this._isGriftHorseFeasible(target)) {
          target.algos.push('meritGrift');
        }
        const defaultIndex = target.algos.indexOf(this.data.defaultAlgo);
        if (defaultIndex > 0) {
          target.algos = [...target.algos.slice(defaultIndex), ...target.algos.slice(0, defaultIndex)];
        }
      }
      solver = new ScammingSolver(
        target.algos[0],
        target.bar,
        target.level,
        target.round,
        target.suspicion,
        target.mark,
      );
      this.solvers[target.id] = solver;
    }
    target.solution = solver.solve(
      target.round,
      target.pip,
      BigInt(target.resolvingBitmap),
      target.multiplierUsed,
      target.driftBitmap,
    );
  }

  _estimateRound(target) {
    // This "turns" from the server gets +2 from temptation and sensitivity (round +1 in these cases) and
    // gets +1 from hesitation (round +2 in this case).
    // The "*Attempt" fields from the server are at most 1 even with multiple attempts.
    return Math.max(
      0,
      (target.turns ?? 0) -
        (target.temptationAttempt ?? 0) -
        (target.sensitivityAttempt ?? 0) +
        (target.hesitationAttempt ?? 0),
    );
  }

  _isDecepticonFeasible(target) {
    const cells = new Set(target.bar);
    return cells.has('temptation') && cells.has('sensitivity') && cells.has('hesitation') && cells.has('concern');
  }

  _isGriftHorseFeasible(target) {
    return target.mark === 'affluent';
  }
}

const SC_ACTION = { strong: 'Fast Fwd', soft: 'Soft Fwd', back: 'Back', capitalize: '$$$', abandon: 'Abandon', resolve: 'Resolve' };
const SC_BTN = { strong: 0, soft: 1, back: 2, accelerate: 3, capitalize: 4 };
const SC_ALGO = { merit: 'Decep', meritGrift: 'Grift' };
let scStore = null;
const scamStore = () => scStore || (scStore = new ScammingStore());
function scamData(d) {
  try { const st = scamStore(); st.setDefaultAlgo(S.scAlgo); st.update(d); } catch (e) { /* bad data: show nothing */ }
}
function scamReset() {   // strategy changed: re-plan every target with the new default
  const st = scamStore();
  st.setDefaultAlgo(S.scAlgo);
  for (const t of Object.values(st.data.targets)) { t.algos = null; t.solution = null; st.solvers[t.id] = null; try { st._solve(t); } catch (e) { /* skip */ } }
  st._save();
}
const shortTime = (sec) => { const h = Math.floor(sec / 3600); return sec <= 0 ? 'Done' : h >= 72 ? Math.floor(h / 24) + 'd' : h > 0 ? h + 'h' : Math.floor(sec / 60) + 'm'; };
function scBadge(el, cls, text, c) {
  let b = el.querySelector('.' + cls);
  if (!text) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'tcd-life ' + cls; el.appendChild(b); }
  if (b.textContent !== text) b.textContent = text;
  if (b.dataset.c !== c) b.dataset.c = c;
}
// Time left on scraping and phishing, time since each spam was last sent, and a warning when cash is under $10,000.
function markScamTimers(root, now) {
  const st = scStore;
  for (const el of root.querySelectorAll('[class*="scraperPhisher___"]')) {
    const label = (el.getAttribute('aria-label') || '').toLowerCase(), f = Object.entries(st.data.farms).find(([type]) => label.includes(type.toLowerCase()));
    const left = f ? f[1].expire - now : null;
    scBadge(el, 'tcd-farm', left == null ? '' : shortTime(left), left > 0 ? 'n' : 'g');
  }
  for (const el of root.querySelectorAll('[class*="optionWithLevelRequirement___"]')) {
    if (!el.closest('.dropdownList, [class*="dropdownList"]')) continue;
    const label = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').toLowerCase();
    const s = Object.entries(st.data.spams).find(([id]) => st.SPAM_ID_MAP[id] && label.includes(st.SPAM_ID_MAP[id]));
    const v = s && s[1], ago = v && v.since && !v.depreciation ? now - v.since : null, h = ago / 3600;
    // Colours follow Crime Morale: green from 1 to 3 days after the last one; "+" means it may have been longer.
    scBadge(el, 'tcd-spam', ago == null ? '' : h >= 192 ? '7d+' : shortTime(Math.max(60, ago)) + (v.accurate ? '' : '+'), h >= 72 ? 'n' : h >= 24 ? 'g' : h >= 12 ? 'a' : 'r');
    el.classList.toggle('tcd-spamrow', ago != null);
  }
  for (const row of rowsIn(root)) {
    if (!row.querySelector('[class*="emailAddresses___"]')) continue;
    const b = row.querySelector('[class*="commitButtonSection___"] button'), low = typeof st.cash === 'number' && st.cash < 10000;
    if (b && (b.dataset.tcdLow === '1') !== low) { if (low) b.dataset.tcdLow = '1'; else delete b.dataset.tcdLow; }
  }
}
function markScamming(root) {
  if (!scStore) return;
  const now = Math.floor(Date.now() / 1000);
  markScamTimers(root, now);
  for (const row of rowsIn(root)) {
    const em = row.querySelector('[class*="email___"]');
    const email = em ? em.textContent.trim() : '';
    const t = email && Object.values(scStore.data.targets).find((x) => x.email === email);
    const btns = [...row.querySelectorAll('.response-type-button, [class*="responseType"] button')];
    let want = -1, res = null;
    if (t && t.solution) {
      const sol = t.solution, accel = sol.multi > t.multiplierUsed;
      const action = accel ? 'accelerate' : sol.action;
      want = action in SC_BTN ? SC_BTN[action] : -1;
      const score = Math.floor(sol.value * 100), algo = (t.algos || [])[0];
      let text = accel ? `Accel ${t.multiplierUsed + 1}/${sol.multi}` : (SC_ACTION[sol.action] || '?');
      if (sol.action === 'capitalize' && !accel) text = '$$$ Cash in';
      text += ' · ' + score + (algo === 'meritGrift' ? '%' : '');
      if (SC_ALGO[algo]) text = SC_ALGO[algo] + ' · ' + text;
      const left = t.expire - now;
      if (left > 0 && left < 12 * 3600) text += ' · ' + lifeText(left)[0].replace(' left', '');
      const c = t.unsynced ? 'n' : sol.action === 'abandon' ? 'r' : algo === 'meritGrift' ? (score < 30 ? 'r' : score < 60 ? 'a' : 'g') : (score < 30 ? 'r' : score < 100 ? 'a' : 'g');
      res = { c, text: t.unsynced ? 'Unsynced · ' + text : text };
      if (sol.action === 'abandon') want = -1;
    }
    btns.forEach((b, i) => { const on = i === want; if (b.classList.contains('tcd-pick') !== on) b.classList.toggle('tcd-pick', on); const dim = on && !!t.unsynced; if (b.classList.contains('tcd-dim') !== dim) b.classList.toggle('tcd-dim', dim); });
    tagRow(row, 'tcd-sc', res, em && em.parentElement);
  }
}

/* ---------------- more crimes: advice read from the page you're viewing ----------------
 * Rules from the Crimes 2.0 In-Depth Guide series on the Torn forums. */
// Casings the Burglary guide recommends per target.
const BURG_CASE = { 'Tool Shed': '1', 'Beach Hut': '1', Bungalow: '1–2', 'Mobile Home': '1', Cottage: '2', Apartment: '4–6', 'Suburban Home': '1–2', 'Secluded Cabin': '1', Farmhouse: '2–3', 'Lake House': '3+', 'Luxury Villa': '4+', 'Manor House': '4–6', 'Funeral Directors': '2–3', 'Self-Storage Facility': '6+', 'Postal Office': '5+', Market: '4–6', 'Cleaning Agency': '2', Barbershop: '1–2', 'Liquor Store': '2', 'Dentists Office': '1–2', Chiropractors: '1–2', 'Recruitment Agency': '4–6', 'Advertising Agency': '4–6', 'Dockside Warehouse': '7+', 'Farm Storage Unit': '4–6', Shipyard: '8+', 'Printing Works': '4–6', Brewery: '8+', Truckyard: '1–2', 'Old Factory': '1', Slaughterhouse: '1–2', 'Paper Mill': '2–3', Foundry: '2–3', 'Fertilizer Plant': '2–3' };
const BURG_ALIAS = { 'Funeral Parlor': 'Funeral Directors', 'Funeral Home': 'Funeral Directors', 'Self Storage': 'Self-Storage Facility', 'Post Office': 'Postal Office', 'Cleaning Firm': 'Cleaning Agency', 'Dentist Office': 'Dentists Office', Chiropractor: 'Chiropractors', 'Temp Agency': 'Recruitment Agency', 'Ad Agency': 'Advertising Agency', Docklands: 'Dockside Warehouse', 'Farm Storage': 'Farm Storage Unit' };
function adviseBurglary(root) {
  for (const row of rowsIn(root)) {
    const meter = row.querySelector('[aria-label^="Confidence"]');
    if (!meter) { tagRow(row, 'tcd-bu', null); continue; }
    const conf = parseInt((meter.getAttribute('aria-label').match(/\d+/) || ['0'])[0], 10);
    const st = ((row.querySelector('[aria-label^="Status"]') || { getAttribute: () => '' }).getAttribute('aria-label') || '');
    const pct = conf >= 100 ? 98 : conf >= 40 ? 90 : conf >= 30 ? 85 : 70;
    const t = ownText(titleOf(row)), key = BURG_ALIAS[t] || (BURG_CASE[t] ? t : Object.keys(BURG_CASE).find((k) => t.startsWith(k)) || BURG_ALIAS[Object.keys(BURG_ALIAS).find((k) => t.startsWith(k))]);
    const aim = key && BURG_CASE[key] ? ' · case ' + BURG_CASE[key] + '×' : '';
    const res = /all clear/i.test(st) ? { c: 'g', text: 'Burgle now · sure thing' } : /danger/i.test(st) ? { c: 'r', text: 'Wait 20–60m' }
      : conf >= 50 ? { c: 'g', text: 'Burgle now · ~' + pct + '%' } : conf >= 30 ? { c: 'a', text: 'Case more · ~' + pct + '%' + aim } : { c: 'r', text: 'Case first · ~' + pct + '%' + aim };
    tagRow(row, 'tcd-bu', res, titleOf(row));
  }
}
const SHOP_TIER = { "sally's sweet shop": 1, "bits 'n' bobs": 1, 'tc clothing': 2, 'super store': 2, pharmacy: 2, 'cyber force': 2, 'jewelry store': 3, "big al's gun shop": 3 };
function adviseShoplifting(root) {
  for (const row of rowsIn(root)) {
    const sec = row.querySelector('[class*="securityMeasuresSection"]');
    if (!sec) continue;
    const el = titleOf(row), store = ownText(el).toLowerCase();
    const parts = (sec.getAttribute('aria-label') || '').replace(/^Status:\s*/i, '').split(/,\s*/).filter(Boolean);
    const active = (p) => /recording|patrolling|enabled|\bon\b|active/i.test(p) && !/disabled|break|away|offline|off\b/i.test(p);
    const on = parts.filter(active), off = parts.filter((p) => !active(p));
    const guardOn = on.some((p) => /guard/i.test(p)), guardOff = off.some((p) => /guard/i.test(p));
    const noto = ((row.querySelector('[class*="notorietyBar"][aria-label]') || { getAttribute: () => '' }).getAttribute('aria-label') || '');
    let res = null;
    if (/high/i.test(noto)) res = { c: 'r', text: 'Too hot · let it cool' };
    else if (parts.length && !on.length) res = { c: 'g', text: 'All security down' };
    else if (guardOff) res = { c: 'g', text: 'Guard away' };
    else if (off.length) res = { c: guardOn ? 'a' : 'g', text: 'Partly down' };
    else if (SHOP_TIER[store] === 3 || guardOn) res = { c: 'r', text: 'Wait' };
    tagRow(row, 'tcd-sh', res, el);
  }
}
// [steps, risky step numbers]
const FORGERY = { "driver's license": [4, []], 'parking permit': [4, []], 'concert ticket': [4, [3]], 'license plate': [6, [4]], 'birth certificate': [5, [4]], diploma: [4, [3, 4]], 'skeleton key': [4, [3]], prescription: [4, []], 'travel visa': [5, [3]], 'id badge': [5, [3, 4, 5]], 'bank check': [6, [3, 4, 5]], 'police badge': [7, [4, 6]], 'atm key': [6, [3, 5]], passport: [12, [3, 4, 7, 8, 12]] };
function adviseForgery(root) {
  for (const row of rowsIn(root)) {
    const m = /Step #(\d+)/.exec(row.textContent || ''), el = titleOf(row);
    const f = m && FORGERY[ownText(el).toLowerCase()];
    tagRow(row, 'tcd-fo', f ? (f[1].includes(+m[1]) ? { c: 'r', text: `Step ${m[1]}/${f[0]} · risky` } : { c: 'g', text: `Step ${m[1]}/${f[0]} · safe` }) : null, el);
  }
  const sk = crimeSkill();
  if (sk != null) headNote = 'Best for skill: ' + (sk < 50 ? "Driver's License" : sk < 90 ? 'Travel Visa' : 'Passport');
}
// Best spray colour per district for cash and for reputation (small samples in the Graffiti guide).
const GRAFFITI = { 'east side': ['purple', 'red'], 'west side': ['green', 'blue'], 'north side': ['green', 'orange'], 'residential district': ['white', 'blue'], 'red-light district': ['green', 'pink'], 'financial district': ['black', 'red'], 'city center': ['green', 'blue'] };
function adviseGraffiti(root) {
  for (const row of rowsIn(root)) {
    const el = titleOf(row), d = GRAFFITI[ownText(el).toLowerCase()];
    const tc = row.querySelector('[class*="tagsCount"]'), tags = tc ? parseInt(tc.textContent.replace(/,/g, ''), 10) : NaN;
    const left = isNaN(tags) ? '' : tags >= 500 ? ' · 5★' : ' · ' + (500 - tags) + ' to 5★';
    tagRow(row, 'tcd-gr', d ? { c: 'n', text: 'Cash ' + d[0] + ' · Rep ' + d[1] + left } : null, el);
  }
}
function adviseSkimming(root) {
  let stored = 0, out = 0;
  for (const row of rowsIn(root)) {
    const t = row.textContent || '';
    if (/Sell Card Details/i.test(t)) { const m0 = /([\d,]+)\s*Card Details/i.exec(t.replace(/Sell Card Details/i, '')); if (m0) stored = +m0[1].replace(/,/g, ''); continue; }
    const isSk = /\d+\s*(?:days?|hours?|mins?|minutes?)/i.test(t) && /Active|Inactive|Found|Removed|Discovered/i.test(t);
    let res = null;
    if (isSk) {
      const m = /([\d,]{1,7})\s*(?:Active|Inactive|Found|Removed|Discovered)/i.exec(t);
      const n = m ? +m[1].replace(/,/g, '') : null;
      if (n != null) out += n;
      if (n != null) res = n >= 250 ? { c: 'g', text: 'Recover · honor ready' } : n >= 13 ? { c: 'g', text: 'Worth recovering' } : n >= 7 ? { c: 'a', text: 'Break-even' } : { c: 'r', text: 'Leave it' };
    }
    tagRow(row, 'tcd-sk', res, titleOf(row));
  }
  // Selling in one go pays more per detail in bigger batches (Card Skimming guide).
  const total = stored + out, TIERS = [[1, 100, 160], [101, 130, 190], [1001, 160, 220], [10000, 190, 250]];
  if (total > 0) {
    const cur = TIERS.filter((x) => total >= x[0]).pop(), nxt = TIERS.find((x) => x[0] > total);
    const k = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'm' : Math.round(v / 1000) + 'k');
    headNote = total.toLocaleString('en-GB') + ' details · sell $' + k(total * cur[1]) + '–$' + k(total * cur[2]) + (nxt ? ' · ' + (nxt[0] - total).toLocaleString('en-GB') + ' to next price tier' : '');
  }
}
// Copy the genre that runs out first at normal sales rates (Bootlegging guide).
const DVD_DEMAND = { Action: 10, Fantasy: 7, Comedy: 7, Drama: 5.5, Thriller: 4, Horror: 3, Romance: 3, 'Sci-Fi': 2 };
let headNote = '';
function adviseBootlegging(root) {
  const stock = {}, sold = {};
  for (const el of root.querySelectorAll('[aria-label]')) { const m = /^(.+?) - ([\d,]+) in stock/.exec(el.getAttribute('aria-label')); if (m && m[1] in DVD_DEMAND) stock[m[1]] = +m[2].replace(/,/g, ''); const m2 = /^(.+?) DVDs sold:\s*([\d,]+)/.exec(el.getAttribute('aria-label')); if (m2 && m2[1] in DVD_DEMAND) sold[m2[1]] = +m2[2].replace(/,/g, ''); }
  if (!Object.keys(stock).length && !Object.keys(sold).length) return;
  const next = Object.keys(DVD_DEMAND).map((g) => [g, (stock[g] || 0) / DVD_DEMAND[g]]).sort((a, b) => a[1] - b[1])[0][0];
  headNote = 'Copy next: ' + next;
  if (Object.keys(sold).length) {   // Cinephile honor: 10,000 sales of each genre
    const short = Object.keys(DVD_DEMAND).map((g) => [g, 10000 - (sold[g] || 0)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
    headNote += short.length ? ' · Cinephile: ' + short.length + ' genres left, most ' + short[0][0] + ' ' + short[0][1].toLocaleString('en-GB') : ' · Cinephile done';
  }
}

// [skill needed, encryption layers, reward low, reward high] per target type (Torn wiki, Cracking).
const CRACK = { colleague: [0, 0, 10, 30], 'ex-boyfriend': [0, 0, 10, 30], 'ex-girlfriend': [0, 0, 10, 30], 'ex-husband': [0, 0, 10, 30], 'ex-wife': [0, 0, 10, 30], friend: [0, 0, 10, 25], informant: [0, 0, 30, 50], juror: [0, 0, 30, 50], neighbor: [0, 0, 10, 25], 'online adversary': [0, 0, 10, 30], 'romantic interest': [0, 0, 10, 30], doctor: [30, 0, 35, 140], judge: [30, 0, 40, 99.6], hacker: [10, 1, 50, 199.8], 'police officer': [20, 1, 40, 90], 'government official': [30, 1, 70, 130], politician: [40, 1, 60, 119.9], 'pornography network': [40, 1, 80.5, 149.8], 'campus network': [50, 1, 60, 180], 'health service': [50, 1, 80.1, 150], 'games developer': [60, 2, 60.1, 149], 'rival corporation': [60, 2, 80.1, 250], 'police department': [70, 3, 100.3, 250], 'criminal syndicate': [70, 3, 100.3, 348.5], government: [80, 3, 150.2, 499.4], 'internet service provider': [80, 3, 175, 294.9], 'armed forces': [90, 9, 400, 749.8], 'intelligence agency': [90, 9, 402.6, 997.6] };
// The section holding the target's name: everything around it up to, but not including, the letters and the button.
function crackBox(row, te) {
  let b = te;
  while (b.parentElement && b.parentElement !== row && !b.parentElement.querySelector('[class*="charSlot"], button, [class*="commitButton"]')) b = b.parentElement;
  return b;
}
function adviseCracking(root) {
  const sk = crimeSkill(), cards = [];
  for (const row of rowsIn(root)) {
    const te = row.querySelector('[class*="type___"]');
    if (!te) continue;
    const n = ownText(te).toLowerCase(), key = CRACK[n] ? n : Object.keys(CRACK).filter((k) => n.includes(k)).sort((a, b) => b.length - a.length)[0];
    const sum = [...row.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') || '').find((a) => /\d+\s*slots/i.test(a)) || '';
    const slots = +((/(\d+)\s*slots/i.exec(sum) || [])[1] || row.querySelectorAll('[class*="charSlot"]').length);
    const found = +((/(\d+)\s*chars? found/i.exec(sum) || [])[1] || 0);
    const enc = /encrypt/i.test(sum) && !/no encryption/i.test(sum);
    if (!key) { tagRow(row, 'tcd-cr', null); continue; }
    const [need, layers, lo, hi] = CRACK[key];
    // Nerve at worst: 7 per character still hidden and per encryption layer, 5 for the final crack.
    const nerve = 7 * Math.max(0, slots - found) + (enc ? 7 * layers : 0) + 5;
    cards.push({ row, te, locked: sk != null && sk < need, need, ppn: (lo + hi) / 2 * 1000 / nerve, nerve });
  }
  const best = cards.filter((c) => !c.locked).sort((a, b) => b.ppn - a.ppn)[0];
  for (const c of cards) {
    const k = c.ppn >= 1000 ? (c.ppn / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : Math.round(c.ppn);
    tagRow(c.row, 'tcd-cr', c.locked ? { c: 'r', text: 'Needs skill ' + c.need, short: 'Skill ' + c.need } : { short: (c === best ? '★ ' : '') + '$' + k + '/N', c: c === best ? 'g' : 'n', text: (c === best ? '★ ' : '') + '~$' + k + '/N · ' + c.nerve + 'N max' }, c.te.parentElement === c.row ? c.te : c.te.parentElement, crackBox(c.row, c.te));
  }
}

function header() {
  const h = document.querySelector('.crimes-app-header');
  if (!h) return;
  let box = h.querySelector('.tcd-head');
  const show = S.morale || S.guides;
  if (!show) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('span'); box.className = 'tcd-head'; h.appendChild(box); }
  const g = GUIDES[slug()];
  const html = (S.morale && morale ? `<span>Morale ${Math.round(morale.value)}%</span>` : '')
    + (S.guides && g ? `<a href="https://wiki.torn.com/wiki/${g}" target="_blank" rel="noopener">Guide</a>` : '') + (headNote ? `<span>${esc(headNote)}</span>` : '');
  if (box.innerHTML !== html) box.innerHTML = html;
}

/* ---------------- running it ---------------- */
GM_addStyle(`
.tcd-head{display:inline-flex;gap:10px;align-items:center;margin-left:10px;font:600 12px/16px var(--tucc-font,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif);color:var(--tucc-muted,#c9c9d1)}
.tcd-head a{color:var(--tucc-accent,#f87171);text-decoration:none}
[data-tcd-pp="1"] .tcd-pp{color:#37b24d!important}[data-tcd-pp="2"] .tcd-pp{color:#95af14!important}[data-tcd-pp="3"] .tcd-pp{color:#f4cc00!important}
[data-tcd-pp="4"] .tcd-pp{color:#fa9201!important}[data-tcd-pp="5"] .tcd-pp{color:#e01111!important}[data-tcd-pp="6"] .tcd-pp{color:#a016eb!important}
[data-tcd-pp="no"] .tcd-pp{opacity:.55}
[data-tcd-best="1"] .tcd-pp::after{content:" ★";color:#f4cc00}
.tcd-guard{position:relative}.tcd-guard::after{content:"";position:absolute;inset:0;z-index:9;background:repeating-linear-gradient(135deg,#2223,#2223 14px,#0003 14px,#0003 16px);cursor:not-allowed}
button[data-tcd-risk="safe"]{box-shadow:inset 0 0 0 3px #37b24d!important}button[data-tcd-risk="moderate"]{box-shadow:inset 0 0 0 2px #74b816!important}
button[data-tcd-risk="unsafe"]{box-shadow:inset 0 0 0 2px #f59f00!important}button[data-tcd-risk="risky"]{box-shadow:inset 0 0 0 2px #f76707!important}
button[data-tcd-risk="dangerous"]{box-shadow:inset 0 0 0 2px #f03e3e!important}
.tcd-opts{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;margin-bottom:8px}.tcd-opt{display:flex;align-items:center;gap:8px;margin:4px 0}.tcd-opt select{margin-left:auto}
.tcd-fg{margin:8px 0}.tcd-fg summary{cursor:pointer;font-weight:700}.tcd-fg table{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:6px;font-size:11px}.tcd-fg th:first-child,.tcd-fg td:first-child{width:28%}.tcd-fg tr.tcd-n td{border-top:0 !important;padding-top:0 !important}.tcd-fg th{font-weight:400;opacity:.7;text-align:left;padding:2px 4px;font-size:10px}.tcd-fg td{padding:3px 4px;border-top:1px solid #8883;vertical-align:middle}.tcd-fg small{opacity:.7}.tcd-b{position:relative}.tcd-b i{display:block;height:6px;border-radius:3px;min-width:2px}.tcd-b u{text-decoration:none;font-size:10px;opacity:.8}
.tcd-wait{visibility:hidden}.tcd-rel{position:relative}.tcd-pick{outline:2px solid var(--tucc-good,#4ade80) !important;outline-offset:1px;border-radius:4px}.tcd-pick.tcd-dim{outline-color:var(--tucc-dim,#a1a1aa) !important}.tcd-tag{position:absolute;left:3px;bottom:3px;z-index:2;pointer-events:none;padding:2px 7px;border-radius:var(--tucc-r2,8px);font:600 10px/13px var(--tucc-font,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif);color:var(--tucc-text,#f4f4f5);background:var(--tucc-s1,#18181b);border:1px solid var(--tucc-line,#3a3a42);border-left:3px solid var(--tucc-dim,#a1a1aa);white-space:nowrap;max-width:104px;box-shadow:0 2px 6px #0006}.tcd-tag[data-c=g]{border-left-color:var(--tucc-good,#4ade80);color:var(--tucc-good,#4ade80)}.tcd-tag[data-c=a]{border-left-color:var(--tucc-warn,#fbbf24);color:var(--tucc-warn,#fbbf24)}.tcd-tag[data-c=r]{border-left-color:var(--tucc-bad,#fda4af);color:var(--tucc-bad,#fda4af)}.tcd-tag[data-c=n]{color:var(--tucc-muted,#c9c9d1)}.tcd-tag b{display:block;font-weight:500;white-space:normal;color:var(--tucc-text,#f4f4f5)}.tcd-hu{left:auto;right:3px;top:3px;bottom:auto}.tcd-tag.tcd-side{left:auto;bottom:auto;right:8px;top:50%;transform:translateY(-50%);text-align:right;border-left-width:1px;border-right:3px solid var(--tucc-dim,#a1a1aa)}.tcd-side[data-c=g]{border-left-color:var(--tucc-line,#3a3a42);border-right-color:var(--tucc-good,#4ade80)}.tcd-side[data-c=a]{border-left-color:var(--tucc-line,#3a3a42);border-right-color:var(--tucc-warn,#fbbf24)}.tcd-side[data-c=r]{border-left-color:var(--tucc-line,#3a3a42);border-right-color:var(--tucc-bad,#fda4af)}.tcd-side b{white-space:normal}.tcd-side{line-height:12px}.tcd-cr.tcd-side{white-space:normal}.tcd-tag.tcd-side.tcd-low{top:auto;bottom:0;transform:none;padding:0 5px;white-space:nowrap;font-size:9px;line-height:11px}
.tcd-life{display:inline-block;margin-left:6px;padding:0 6px;border-radius:var(--tucc-r2,8px);font:600 10px/15px var(--tucc-font,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif);color:var(--tucc-good,#4ade80);background:var(--tucc-s1,#18181b);border:1px solid var(--tucc-line,#3a3a42)}
.tcd-life[data-c="a"]{color:var(--tucc-warn,#fbbf24)}.tcd-life[data-c="r"]{color:var(--tucc-bad,#fda4af)}
.tcd-life[data-c="n"]{color:var(--tucc-muted,#c9c9d1)}.tcd-farm{display:block;width:max-content;margin:2px auto 0}.tcd-spam{position:absolute;right:4px;top:50%;transform:translateY(-50%)}
.tcd-spamrow{position:relative}.tcd-spamrow [class*="levelLabel___"],.tcd-spamrow [class*="separator___"]{display:none}
button[data-tcd-low]{position:relative}button[data-tcd-low]::after{content:"Low cash";position:absolute;left:0;width:100%;top:calc(100% - 4px);font:600 11px/1 var(--tucc-font,system-ui,sans-serif);color:var(--tucc-bad-strong,#e03131);text-align:center}
[data-tcd-open="1"]{box-shadow:inset 3px 0 0 #37b24d}
`);

let queued = false;
function schedule() { if (queued || !document.body) return; queued = true; requestAnimationFrame(run); }
function run() {
  queued = false;
  headNote = '';
  const s = slug(), root = document.querySelector('.crimes-app, #react-root') || document.body;
  if (s === 'pickpocketing' && S.pp) markPickpocketing(root);
  if (s === 'disposal' && S.disposal) markDisposal(root);
  if (s === 'burglary' && S.burglary) { markBurglary(root); adviseBurglary(root); }
  if (s === 'forgery' && S.forgery) adviseForgery(root);
  if (s === 'bootlegging' && S.bootleg) adviseBootlegging(root);
  if (s === 'cracking' && S.cracking) adviseCracking(root);
  if (s === 'graffiti' && S.graffiti) adviseGraffiti(root);
  if (s === 'cardskimming' && S.skimming) adviseSkimming(root);
  if (s === 'arson' && S.arson) markArson(root);
  if (s === 'hustling' && S.hustling) markHustling(root);
  if (s === 'scamming' && S.scam) markScamming(root);
  if (s === 'shoplifting' && S.shoplift) { adviseShoplifting(root); markShoplifting(root); loadShops(false); }
  header();
}
function clearMarks() {
  document.querySelectorAll('[data-tcd-pp],[data-tcd-best],[data-tcd-risk],[data-tcd-open]').forEach((e) => { delete e.dataset.tcdPp; delete e.dataset.tcdBest; delete e.dataset.tcdRisk; delete e.dataset.tcdOpen; });
  document.querySelectorAll('.tcd-guard').forEach((e) => e.classList.remove('tcd-guard'));
  document.querySelectorAll('.tcd-life, .tcd-tag').forEach((e) => e.remove());
  document.querySelectorAll('.tcd-spamrow').forEach((e) => e.classList.remove('tcd-spamrow'));
  document.querySelectorAll('[data-tcd-low]').forEach((e) => { delete e.dataset.tcdLow; });
  document.querySelectorAll('.tcd-rel').forEach((e) => e.classList.remove('tcd-rel'));
  document.querySelectorAll('.tcd-pick').forEach((e) => e.classList.remove('tcd-pick', 'tcd-dim'));
}
let w = null;
// The reply reader above starts with the page; everything on screen waits for the page to exist.
function start() {
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'aria-label'] });   // rows move by style; fire and audience bars change their labels
  window.addEventListener('hashchange', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  tucc.every(1000, () => { if (/^(pickpocketing|burglary|arson|scamming)$/.test(slug())) schedule(); });   // guard timing and expiry countdowns
  schedule();
  w = tucc.ui.window('crimedesk', 'Crime Desk', 'TUCC');
  w.body.addEventListener('change', (e) => { const k = e.target.dataset && e.target.dataset.pick; if (!k) return; S[k] = e.target.value; save(); if (k === 'scAlgo') scamReset(); clearMarks(); schedule(); render(); });
  w.body.addEventListener('change', (e) => { const k = e.target.dataset && e.target.dataset.k; if (!k) return; S[k] = e.target.checked; save(); clearMarks(); schedule(); render(); });
  w.body.addEventListener('click', (e) => { const a = e.target.closest('[data-act="shops"]'); if (a) loadShops(true); });
  w.onopen = () => { render(); if (S.shoplift && !shops) loadShops(false); };
  tucc.menu('Open Crime Desk', () => w.open());
  if (w.wasOpen()) w.open();
}
if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });

/* ---------------- window: settings and shop security ---------------- */
const OPTS = [['morale', 'Morale'], ['guides', 'Guide link'], ['bootleg', 'Bootlegging'], ['graffiti', 'Graffiti'], ['shoplift', 'Shoplifting'], ['pp', 'Pickpocketing'], ['ppGuard', 'Pickpocket row guard'], ['skimming', 'Card Skimming'], ['burglary', 'Burglary'], ['hustling', 'Hustling'], ['disposal', 'Disposal'], ['cracking', 'Cracking'], ['forgery', 'Forgery'], ['scam', 'Scamming'], ['arson', 'Arson'], ['arsonPpn', 'Arson profit / nerve']];
// A choice shown beside its crime's switch: [setting, [[value, label], ...]]
const PICKS = { hustling: ['huAim', [['skill', 'Skill'], ['money', 'Money']]], scam: ['scAlgo', [['exp', 'Exp'], ['merit', 'Decepticon'], ['meritGrift', 'Grift Horse']]], arson: ['arsonMode', [['lean', 'Lean'], ['max', 'Max payout']]] };
// Fuel stats, each out of 10 (spread out of 100%). Data from Torn Arson Helper by PedroXimenez (MIT).
// name, type, power, momentum, spread %, ignite risk, stoke risk, suspicion, note
const FUELS = [
  ['Gasoline', 'Liquid', 1.5, 6, 37.5, 1, 7, 9, 'Cheap. Risky to stoke with.'],
  ['Diesel', 'Liquid', 2, 5, 16, 0, 1, 7, 'Safest to light. Raises visibility.'],
  ['Kerosene', 'Liquid', 2, 10, 25, 1, 3, 3, 'Low suspicion. Good starter.'],
  ['Potassium Nitrate', 'Solid', 10, 6, 0, 3, 1, 3, 'Strongest, one area. Safe to stoke with.'],
  ['Magnesium', 'Solid', 8, 6, 0, 3, 4, 10, 'Slows the fire crew. Very visible.'],
  ['Thermite', 'Solid', 7, 4, 0, 3, 7, 7, 'More damage. Best for total destruction.'],
  ['Oxygen', 'Gas', 6, 2, 65, 2, 1, 1, 'Boosts every area. Safe to stoke with.'],
  ['Methane', 'Gas', 4, 1, 84, 2, 3, -3, 'Lowers suspicion.'],
  ['Hydrogen', 'Gas', 4, 1, 100, 2, 3, 1, 'Evens the fire out across all areas.'],
];
function fuelGuide() {
  const bar = (v, max, risk) => { const pc = Math.max(0, Math.min(100, v / max * 100)); const col = !risk ? 'var(--tucc-info,#93c5fd)' : v <= 2 ? 'var(--tucc-good,#4ade80)' : v <= 5 ? 'var(--tucc-warn,#fbbf24)' : 'var(--tucc-bad,#fda4af)'; return `<td class="tcd-b"><i style="width:${pc}%;background:${v < 0 ? 'var(--tucc-good,#4ade80)' : col}"></i><u>${v}</u></td>`; };
  return `<details class="tcd-fg"><summary>Fuel guide</summary><table><thead><tr><th>Fuel</th><th>Power</th><th>Mom.</th><th>Spread</th><th>Ignite</th><th>Stoke</th><th>Susp.</th></tr></thead><tbody>${FUELS.map((f) => `<tr><td><b>${f[0]}</b></td>${bar(f[2], 10)}${bar(f[3], 10)}${bar(f[4], 100)}${bar(f[5], 10, 1)}${bar(f[6], 10, 1)}${bar(f[7], 10, 1)}</tr><tr class="tcd-n"><td colspan="7"><small>${f[1]} · ${esc(f[8])}</small></td></tr>`).join('')}</tbody></table><p class="note">Out of 10 (Spread is %). Ignite, Stoke: risk when lighting or stoking with it. Susp.: suspicion. Igniter suspicion: Lighter 1, Molotov 6, Flamethrower 8. Dampeners: Blanket cuts intensity by 25% but crits often; Sand and Fire Extinguisher lower momentum.</p></details>`;
}
function render() {
  if (!w || !w.isOpen()) return;
  const sh = !S.shoplift ? '' : shopErr ? `<div class="note bad">${esc(shopErr)}</div>`
    : !shops ? '<div class="note">Shop security loads when you open Shoplifting.</div>'
    : `<table><thead><tr><th>Shop</th><th class="n">Security down</th></tr></thead><tbody>${shops.map((s) => `<tr${s.total && s.down === s.total ? ' class="good"' : ''}><td>${esc(s.name)}</td><td class="n">${s.down}/${s.total}</td></tr>`).join('')}</tbody></table>`;
  const pick = (k) => { const p = PICKS[k]; return p && S[k] ? `<select data-pick="${p[0]}">${p[1].map(([v, t]) => `<option value="${v}"${S[p[0]] === v ? ' selected' : ''}>${t}</option>`).join('')}</select>` : ''; };
  const PNAME = { hustling: 'Hustling aim', scam: 'Scamming strategy', arson: 'Arson fuel' };
  w.set(`<div class="tcd-opts">${OPTS.map(([k, t]) => `<label class="sw"><input type="checkbox" data-k="${k}"${S[k] ? ' checked' : ''}> ${esc(t)}</label>`).join('')}</div>
    ${Object.keys(PICKS).filter((k) => S[k]).map((k) => `<div class="tcd-opt">${PNAME[k]}${pick(k)}</div>`).join('')}
    ${S.scam && S.scAlgo === 'meritGrift' ? '<div class="note bad">Grift Horse doesn\'t avoid critical failures. Affluent marks only.</div>' : ''}
    ${S.arson ? fuelGuide() : ''}
    ${S.shoplift ? `<details class="tcd-fg"${shops ? ' open' : ''}><summary>Shop security <button type="button" class="b" data-act="shops" style="float:right;margin-top:-3px">Refresh</button></summary>${sh}</details>` : ''}
    <p class="note">Highlights only. Crime Desk never commits a crime for you.</p>`);
}
