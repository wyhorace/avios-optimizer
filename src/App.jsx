import { useMemo, useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
  LineChart, Line, ReferenceLine, CartesianGrid,
} from "recharts";

/* ------------------------------- HELPERS -------------------------------- */
const gbp = (n, dp = 0) =>
  "£" + Number(n).toLocaleString("en-GB", { maximumFractionDigits: dp, minimumFractionDigits: dp });
const kFmt = (n) => "£" + Math.round(n / 1000) + "k";

/* ----------------------------- DATA & MATHS ----------------------------- */
/* User's fares: London <-> Hong Kong return, per person */
const FARES = {
  econ: { label: "Economy",      code: "Y", cash: 1200, avios: 44000,  tax: 330, color: "#2E86AB" },
  pe:   { label: "Prem economy", code: "W", cash: 2100, avios: 85250,  tax: 530, color: "#BF6B3F" },
  biz:  { label: "Business",     code: "J", cash: 3900, avios: 121000, tax: 780, color: "#B8860B" },
};

const straightVal = (c) => (FARES[c].cash - FARES[c].tax) / FARES[c].avios; // £ per Avios
const amexBoostVal = (c) => 2 * straightVal(c); // 2-4-1 for two, or 50%-off solo
const BC_BOOST = { // upgrade voucher: fly cabin, pay next cabin down
  pe:  (FARES.pe.cash  - FARES.pe.tax)  / FARES.econ.avios, // 3.57p
  biz: (FARES.biz.cash - FARES.biz.tax) / FARES.pe.avios,   // 3.66p
};
const BC_LOWER_AVIOS = { pe: FARES.econ.avios, biz: FARES.pe.avios };

/* Card terms — verified June 2026. Cashback caps are editable in the UI. */
const CARDS = {
  cash1: {
    name: "Lloyds 1% debit", short: "Lloyds 1%", issuer: "Lloyds Premier / Ultra",
    fee: 0, earn: 0, cashRate: 0.01, color: "#9AA3B5", network: "any",
    cashNote: "1% everywhere — outclassed by Trading 212 at 1.5%",
    terms: "1% cash on everything · no fee · monthly cap editable above",
  },
  cash15: {
    name: "Trading 212 1.5% debit", short: "T212 1.5%", issuer: "Trading 212",
    fee: 0, earn: 0, cashRate: 0.015, color: "#67748F", network: "any",
    cashNote: "1.5% on everything, fully flexible",
    terms: "1.5% cash on everything · no fee · monthly cap editable above",
  },
  cash2: {
    name: "Chase 2% debit", short: "Chase 2%", issuer: "Chase · designated categories",
    fee: 0, earn: 0, cashRate: 0.02, color: "#39496E", network: "any",
    cashNote: "2% only on Chase's designated categories — best case shown",
    terms: "2% cash on designated categories only · modelled as if all spend qualified · cap editable above",
  },
  freeAmex: {
    name: "BA Amex (free)", short: "BA Amex", issuer: "American Express",
    fee: 0, earn: 1, color: "#0E94C2", network: "amex",
    voucherAt: 15000, voucherCabins: ["econ"], validity: 12,
    terms: "1 Avios/£ · voucher at £15k Amex spend · economy only · 12-month voucher",
  },
  bapp: {
    name: "BA Amex Premium Plus", short: "Amex Prem+", issuer: "American Express",
    fee: 300, earn: 1.5, color: "#C7901C", network: "amex",
    voucherAt: 15000, voucherCabins: ["econ", "pe", "biz"], validity: 24,
    terms: "1.5 Avios/£ · £300/yr · voucher at £15k Amex spend · any cabin · 24-month voucher",
  },
  freeBC: {
    name: "Barclaycard Avios (free)", short: "Barclaycard", issuer: "Barclays · Mastercard",
    fee: 0, earn: 1, color: "#5B5BD6", network: "any",
    voucherAt: 20000, upgrade: true, validity: 24,
    terms: "1 Avios/£ · upgrade voucher at £20k (or 7,000 Avios) · 24-month voucher",
  },
  bcPlus: {
    name: "Barclaycard Avios Plus", short: "B'card Plus", issuer: "Barclays · Mastercard",
    fee: 240, earn: 1.5, color: "#0E9B72", network: "any",
    voucherAt: 10000, upgrade: true, validity: 24,
    terms: "1.5 Avios/£ · £240/yr · upgrade voucher at £10k (or 7,000 Avios) · 24-month voucher",
  },
};
const ORDER = ["cash1", "cash15", "cash2", "freeAmex", "bapp", "freeBC", "bcPlus"];
const CASH_KEYS = ["cash1", "cash15", "cash2"];

/*
 Model (steady state, one voucher per qualifying year):
 - Cashback: annual value = min(spend × rate, monthly cap × 12).
 - Amex cards: amexShare of spend goes on the Amex; the rest falls back to the free
   Barclaycard Avios at 1/£ (same BA account, same redemption value).
 - Voucher boost applies to as many Avios per year as one voucher can carry;
   any surplus Avios redeem at the straight rate.
 - Barclaycard voucher can't be used into economy → take 7,000 Avios instead.
*/
function evaluate(key, spend, cabin, party, amexShare, caps) {
  const card = CARDS[key];
  const sv = straightVal(cabin);

  if (card.cashRate) {
    const raw = spend * card.cashRate;
    const capAnnual = (caps[key] || 0) * 12;
    const net = capAnnual > 0 ? Math.min(raw, capAnnual) : raw;
    const capped = capAnnual > 0 && raw > capAnnual + 0.5;
    return { key, net, gross: net, base: net, uplift: 0, fee: 0, avios: 0, capped,
      voucher: "none", retPct: (net / spend) * 100, tripYears: null,
      note: capped ? `£${caps[key]}/m cap binds — ceiling ${gbp(capAnnual)}/yr` : card.cashNote };
  }

  let avios, onAmex = 0;
  if (card.network === "amex") {
    onAmex = spend * amexShare;
    avios = onAmex * card.earn + (spend - onAmex) * 1; // backup: free Barclaycard 1/£
  } else {
    avios = spend * card.earn;
  }

  const hits = card.voucherAt ? (card.network === "amex" ? onAmex : spend) >= card.voucherAt : false;
  let bonusAvios = 0, boost = null, capacity = 0, voucher = "none", note = "";

  if (card.voucherAt && !hits) {
    voucher = "locked";
    const basis = card.network === "amex" ? onAmex : spend;
    note = `£${Math.ceil((card.voucherAt - basis)).toLocaleString()} short of the £${(card.voucherAt/1000)}k trigger`;
  } else if (hits && card.upgrade) {
    if (cabin === "econ") {
      voucher = "swap"; bonusAvios = 7000; note = "Voucher can't upgrade into economy — 7,000 Avios taken instead";
    } else {
      voucher = "active"; boost = BC_BOOST[cabin];
      capacity = BC_LOWER_AVIOS[cabin]; // per year, solo or stacked-couple alike
      note = "Upgrade voucher: fly " + FARES[cabin].label.toLowerCase() + ", pay the cabin below";
    }
  } else if (hits) {
    if (card.voucherCabins.includes(cabin)) {
      voucher = "active"; boost = amexBoostVal(cabin);
      capacity = party === "couple" ? FARES[cabin].avios : FARES[cabin].avios / 2;
      note = party === "couple" ? "2-4-1: companion flies for taxes only" : "Solo: 50% off the Avios price";
    } else {
      voucher = "offtarget"; note = "Voucher is economy-only — no help in " + FARES[cabin].label.toLowerCase();
    }
  }

  avios += bonusAvios;
  const share = boost ? Math.min(1, capacity / avios) : 0;
  const blended = boost ? share * boost + (1 - share) * sv : sv;
  const base = avios * sv;
  const uplift = avios * (blended - sv);
  const gross = base + uplift;
  const net = gross - card.fee;

  // Avios needed for one trip under this strategy
  let tripAvios;
  if (voucher === "active" && card.upgrade) tripAvios = (party === "couple" ? 2 : 1) * BC_LOWER_AVIOS[cabin];
  else if (voucher === "active") tripAvios = party === "couple" ? FARES[cabin].avios : FARES[cabin].avios / 2;
  else tripAvios = (party === "couple" ? 2 : 1) * FARES[cabin].avios;
  const tripYears = avios > 0 ? tripAvios / avios : null;

  return { key, net, gross, base, uplift, fee: card.fee, avios, voucher, capped: false,
    retPct: (net / spend) * 100, tripYears, tripAvios, note };
}

/* -------------------------------- THEME ---------------------------------- */
const T = {
  page: "#F4F1E8", panel: "#FFFFFF", line: "#E2DCCB", track: "#EFEAD9",
  ink: "#1B2440", sub: "#56607A", faint: "#8A92A8",
  gold: "#B8860B", red: "#C75B4A",
};

/* -------------------------------- APP ----------------------------------- */
export default function App() {
  const [spend, setSpend] = useState(12000);
  const [cabin, setCabin] = useState("pe");
  const [party, setParty] = useState("solo");
  const [amexShare, setAmexShare] = useState(1);
  const [caps, setCaps] = useState({ cash1: 10, cash15: 15, cash2: 15 });
  const [showTerms, setShowTerms] = useState(false);

  const results = useMemo(
    () => ORDER.map((k) => evaluate(k, spend, cabin, party, amexShare, caps)),
    [spend, cabin, party, amexShare, caps]
  );
  const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
  const sorted = [...results].sort((a, b) => b.net - a.net);

  // Prefer a fee-free card when it's within £25/yr; flag decade-long horizons
  let winner = sorted[0];
  const nearFree = sorted.find((r) => CARDS[r.key].fee === 0 && winner.net - r.net < 25);
  if (CARDS[winner.key].fee > 0 && nearFree) winner = nearFree;
  const bestCash = CASH_KEYS.map((k) => byKey[k]).sort((a, b) => b.net - a.net)[0];
  const slowBurn = !CARDS[winner.key].cashRate && winner.tripYears && winner.tripYears > 6;
  if (slowBurn && bestCash.net > winner.net * 0.55) winner = bestCash;
  const runnerUp = sorted.find((r) => r.key !== winner.key);

  // Curve data for value-vs-spend chart
  const curve = useMemo(() => {
    const pts = [];
    for (let s = 5000; s <= 40000; s += 500) {
      const row = { spend: s };
      ORDER.forEach((k) => (row[k] = Math.round(evaluate(k, s, cabin, party, amexShare, caps).net)));
      pts.push(row);
    }
    return pts;
  }, [cabin, party, amexShare, caps]);

  // Threshold tip: would a little more spend change the picture?
  const tip = useMemo(() => {
    const candidates = [
      { at: 10000, card: "bcPlus" }, { at: 15000 / amexShare, card: "bapp" },
      { at: 15000 / amexShare, card: "freeAmex" }, { at: 20000, card: "freeBC" },
    ];
    for (const c of candidates.sort((a, b) => a.at - b.at)) {
      if (c.at > spend && c.at - spend <= 4000) {
        const now = evaluate(c.card, spend, cabin, party, amexShare, caps);
        const then = evaluate(c.card, Math.ceil(c.at / 100) * 100, cabin, party, amexShare, caps);
        if (then.voucher !== now.voucher && then.net > winner.net) {
          return `Spend ${gbp(c.at - spend)} more per year and the ${CARDS[c.card].name} voucher unlocks — worth ~${gbp(then.net)}/yr at that level.`;
        }
      }
    }
    return null;
  }, [spend, cabin, party, amexShare, caps, winner.net]);

  const W = CARDS[winner.key];
  const wr = winner;
  const cashNow = byKey.cash15.net;
  const maxGross = Math.max(...results.map((r) => r.gross), 1);

  const passNote =
    CARDS[wr.key].cashRate
      ? slowBurn ? "An Avios card edges ahead on paper, but the first redemption sits 6+ years out at this spend. Take the certain cash." : `${wr.note}. Below the voucher thresholds, certain cash beats slow Avios.`
      : `${wr.note}. Roughly ${(wr.net / Math.max(cashNow, 1)).toFixed(1)}× the value of capped 1.5% cashback at this spend.`;

  const setCap = (k, v) => setCaps((c) => ({ ...c, [k]: Math.max(0, Math.min(500, Number(v) || 0)) }));

  return (
    <div className="min-h-screen" style={{ background: T.page, color: T.ink, fontFamily: "'Archivo', system-ui, sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;900&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
        .mono { font-family: 'IBM Plex Mono', monospace; }
        input[type=range]{ -webkit-appearance:none; appearance:none; height:5px; border-radius:3px; background:#DDD6C4; outline:none; }
        input[type=range]::-webkit-slider-thumb{ -webkit-appearance:none; appearance:none; width:22px; height:22px; border-radius:50%; background:#B8860B; border:3px solid #FFFFFF; box-shadow:0 1px 3px rgba(27,36,64,0.35); cursor:pointer; }
        input[type=range]::-moz-range-thumb{ width:22px; height:22px; border-radius:50%; background:#B8860B; border:3px solid #FFFFFF; box-shadow:0 1px 3px rgba(27,36,64,0.35); cursor:pointer; }
        input[type=number]{ -moz-appearance:textfield; }
        input[type=number]::-webkit-outer-spin-button, input[type=number]::-webkit-inner-spin-button{ -webkit-appearance:none; margin:0; }
        @media (prefers-reduced-motion: reduce){ *{ transition:none !important; animation:none !important; } }
      `}</style>

      <div className="max-w-2xl mx-auto px-4 pb-16">

        {/* ------------------------------ HEADER ------------------------------ */}
        <header className="pt-8 pb-6">
          <div className="mono text-[11px] tracking-[0.25em] uppercase" style={{ color: T.faint }}>Card value optimiser</div>
          <h1 className="text-3xl font-black leading-tight mt-1" style={{ letterSpacing: "-0.01em" }}>
            Avios or cashback?
          </h1>
          {/* Route arc */}
          <div className="mt-4">
            <svg viewBox="0 0 320 64" className="w-full h-14">
              <path d="M16 52 Q160 -14 304 52" fill="none" stroke="#D8D1BD" strokeWidth="1.5" strokeDasharray="1 5" />
              <path d="M16 52 Q160 -14 304 52" fill="none" stroke={T.gold} strokeWidth="1.5" strokeDasharray="160 1000" />
              <circle cx="16" cy="52" r="3.5" fill={T.ink} />
              <circle cx="304" cy="52" r="3.5" fill={T.ink} />
              <text x="16" y="63" fill={T.sub} fontSize="10" fontFamily="IBM Plex Mono" textAnchor="start">LHR · LONDON</text>
              <text x="304" y="63" fill={T.sub} fontSize="10" fontFamily="IBM Plex Mono" textAnchor="end">HKG · HONG KONG</text>
            </svg>
          </div>
          <p className="text-sm mt-2 leading-relaxed" style={{ color: T.sub }}>
            Seven real UK cards, your fares, June-2026 voucher rules. Set your spending and see what each card is actually worth per year.
          </p>
        </header>

        {/* ----------------------------- CONTROLS ----------------------------- */}
        <section className="rounded-2xl p-5" style={{ background: T.panel, border: `1px solid ${T.line}`, boxShadow: "0 1px 4px rgba(27,36,64,0.06)" }}>
          <div className="flex items-end justify-between">
            <label className="text-xs uppercase tracking-widest font-semibold" style={{ color: T.sub }}>Annual card spending</label>
            <div className="mono text-2xl font-semibold">{gbp(spend)}</div>
          </div>
          <input
            type="range" min={5000} max={40000} step={500} value={spend}
            onChange={(e) => setSpend(+e.target.value)}
            className="w-full mt-3" aria-label="Annual card spending"
          />
          <div className="mono flex justify-between text-[10px] mt-1" style={{ color: T.faint }}>
            <span>£5k</span><span>£15k</span><span>£25k</span><span>£40k</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5">
            <div>
              <div className="text-xs uppercase tracking-widest font-semibold mb-2" style={{ color: T.sub }}>Cabin you redeem for</div>
              <div className="flex gap-2">
                {Object.entries(FARES).map(([k, f]) => (
                  <button key={k} onClick={() => setCabin(k)}
                    className="flex-1 rounded-lg px-2 py-2 text-sm font-semibold transition-colors"
                    style={{
                      background: cabin === k ? f.color : "transparent",
                      color: cabin === k ? "#FFFFFF" : T.sub,
                      border: `1.5px solid ${cabin === k ? f.color : T.line}`,
                    }}>
                    <span className="mono text-[10px] block opacity-80">{f.code}</span>{f.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-widest font-semibold mb-2" style={{ color: T.sub }}>Who&rsquo;s flying</div>
              <div className="flex gap-2">
                {[["solo", "Just me"], ["couple", "Two of us"]].map(([k, l]) => (
                  <button key={k} onClick={() => setParty(k)}
                    className="flex-1 rounded-lg px-2 py-2 text-sm font-semibold transition-colors"
                    style={{
                      background: party === k ? T.ink : "transparent",
                      color: party === k ? "#FFFFFF" : T.sub,
                      border: `1.5px solid ${party === k ? T.ink : T.line}`,
                    }}>{l}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex justify-between items-center">
              <label className="text-xs uppercase tracking-widest font-semibold" style={{ color: T.sub }}>Spending where Amex is accepted</label>
              <span className="mono text-sm font-semibold">{Math.round(amexShare * 100)}%</span>
            </div>
            <input type="range" min={70} max={100} step={5} value={amexShare * 100}
              onChange={(e) => setAmexShare(+e.target.value / 100)} className="w-full mt-2"
              aria-label="Share of spending where Amex is accepted" />
            <p className="text-[11px] mt-1" style={{ color: T.faint }}>
              Where Amex isn&rsquo;t taken, spend falls back to the free Barclaycard at 1 Avios/£ — but it doesn&rsquo;t count toward the £15k Amex voucher.
            </p>
          </div>

          {/* Cashback caps */}
          <div className="mt-5 pt-4" style={{ borderTop: `1px solid ${T.line}` }}>
            <div className="text-xs uppercase tracking-widest font-semibold" style={{ color: T.sub }}>Cashback monthly caps</div>
            <div className="grid grid-cols-3 gap-2 mt-2">
              {CASH_KEYS.map((k) => (
                <div key={k} className="rounded-lg px-2.5 py-2" style={{ border: `1.5px solid ${T.line}`, background: T.page }}>
                  <div className="mono text-[10px]" style={{ color: T.sub }}>{CARDS[k].short}</div>
                  <div className="flex items-center gap-1 mt-0.5">
                    <span className="mono text-sm" style={{ color: T.faint }}>£</span>
                    <input type="number" min={0} max={500} value={caps[k]}
                      onChange={(e) => setCap(k, e.target.value)}
                      className="mono w-full bg-transparent text-base font-semibold outline-none"
                      style={{ color: T.ink }} aria-label={`${CARDS[k].name} monthly cashback cap`} />
                    <span className="mono text-[10px]" style={{ color: T.faint }}>/m</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] mt-1.5" style={{ color: T.faint }}>
              Defaults are examples (e.g. Lloyds £10/m) — edit to match current T&amp;Cs. Set 0 for no cap.
            </p>
          </div>
        </section>

        {/* --------------------------- BOARDING PASS --------------------------- */}
        <section className="mt-6">
          <div className="text-xs uppercase tracking-widest font-semibold mb-2" style={{ color: T.sub }}>Best card for these numbers</div>
          <div className="relative rounded-2xl overflow-hidden" style={{ background: "#14213D", color: "#F4EFE2", boxShadow: "0 6px 18px rgba(20,33,61,0.25)" }}>
            <div className="flex">
              <div className="flex-1 p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="mono text-[10px] tracking-[0.2em] uppercase" style={{ color: "#9FB0D6" }}>Boarding · best value</div>
                    <div className="text-xl font-black leading-tight mt-0.5">{W.name}</div>
                    <div className="mono text-[11px]" style={{ color: "#9FB0D6" }}>{W.issuer}</div>
                  </div>
                  <div className="text-right">
                    <div className="mono text-[10px] uppercase" style={{ color: "#9FB0D6" }}>Class</div>
                    <div className="mono text-2xl font-semibold" style={{ color: "#F2C75C" }}>{FARES[cabin].code}</div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 mt-4">
                  <div>
                    <div className="mono text-[10px] uppercase" style={{ color: "#9FB0D6" }}>Net value / yr</div>
                    <div className="mono text-lg font-semibold">{gbp(wr.net)}</div>
                  </div>
                  <div>
                    <div className="mono text-[10px] uppercase" style={{ color: "#9FB0D6" }}>Return on spend</div>
                    <div className="mono text-lg font-semibold">{wr.retPct.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="mono text-[10px] uppercase" style={{ color: "#9FB0D6" }}>{CARDS[wr.key].cashRate ? "Avios earned" : "One trip every"}</div>
                    <div className="mono text-lg font-semibold">
                      {CARDS[wr.key].cashRate ? "—" : wr.tripYears < 1 ? "<1 yr" : `${wr.tripYears.toFixed(1)} yrs`}
                    </div>
                  </div>
                </div>

                <p className="text-[13px] leading-relaxed mt-3" style={{ color: "#D4DCEE" }}>{passNote}</p>
                {runnerUp && (
                  <p className="mono text-[11px] mt-2" style={{ color: "#9FB0D6" }}>
                    Next best: {CARDS[runnerUp.key].short} at {gbp(runnerUp.net)}/yr ({gbp(wr.net - runnerUp.net)} behind)
                  </p>
                )}
              </div>
              {/* stub */}
              <div className="w-16 shrink-0 relative flex flex-col items-center justify-center"
                style={{ borderLeft: "2px dashed #3A4664" }}>
                <div className="absolute -top-2 -left-2 w-4 h-4 rounded-full" style={{ background: T.page }} />
                <div className="absolute -bottom-2 -left-2 w-4 h-4 rounded-full" style={{ background: T.page }} />
                <div className="mono text-[10px]" style={{ writingMode: "vertical-rl", color: "#9FB0D6" }}>
                  LHR ⇄ HKG · {party === "couple" ? "PAX 2" : "PAX 1"}
                </div>
              </div>
            </div>
          </div>

          {tip && (
            <div className="mt-3 rounded-xl px-4 py-3 text-[13px]" style={{ background: "#EAF3DC", border: "1px solid #A9C77E", color: "#3F5A1E" }}>
              ✦ {tip}
            </div>
          )}
          {slowBurn && !CARDS[winner.key].cashRate && (
            <div className="mt-3 rounded-xl px-4 py-3 text-[13px]" style={{ background: "#F7ECD9", border: "1px solid #D9B36C", color: "#6E5320" }}>
              Heads-up: your first {FARES[cabin].label.toLowerCase()} redemption is ~{wr.tripYears.toFixed(1)} years of earning away. Top up via sign-up bonuses, Nectar or a partner&rsquo;s card — or take the cashback.
            </div>
          )}
        </section>

        {/* ----------------------- NET VALUE COMPARISON ----------------------- */}
        <section className="mt-8">
          <h2 className="text-lg font-bold">What each card pays you per year</h2>
          <p className="text-[12px] mb-3" style={{ color: T.sub }}>Avios valued at your own redemption rates, voucher boost included, fees and caps applied.</p>
          <div className="rounded-2xl p-4" style={{ background: T.panel, border: `1px solid ${T.line}` }}>
            <ResponsiveContainer width="100%" height={310}>
              <BarChart data={results.map((r) => ({ name: CARDS[r.key].short, net: Math.round(r.net), key: r.key }))}
                layout="vertical" margin={{ left: 8, right: 48, top: 4, bottom: 0 }}>
                <XAxis type="number" tick={{ fill: T.sub, fontSize: 11, fontFamily: "IBM Plex Mono" }}
                  tickFormatter={(v) => "£" + v} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={92}
                  tick={{ fill: T.ink, fontSize: 12, fontFamily: "IBM Plex Mono" }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: "rgba(27,36,64,0.05)" }}
                  contentStyle={{ background: "#FFFFFF", border: `1px solid ${T.line}`, borderRadius: 10, fontFamily: "IBM Plex Mono", fontSize: 12, color: T.ink }}
                  labelStyle={{ color: T.ink, fontWeight: 600 }} formatter={(v) => [gbp(v) + "/yr", "Net value"]} />
                <Bar dataKey="net" radius={[0, 6, 6, 0]} isAnimationActive={false}
                  label={{ position: "right", fill: T.ink, fontSize: 11, fontFamily: "IBM Plex Mono", formatter: (v) => gbp(v) }}>
                  {results.map((r) => (
                    <Cell key={r.key} fill={CARDS[r.key].color} fillOpacity={r.key === winner.key ? 1 : 0.78} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>

            {/* voucher / cap status row */}
            <div className="grid grid-cols-1 gap-1.5 mt-2">
              {results.filter((r) => !CARDS[r.key].cashRate || r.capped).map((r) => (
                <div key={r.key} className="flex items-center gap-2 text-[11px]">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: CARDS[r.key].color }} />
                  <span className="mono w-24 shrink-0 font-medium" style={{ color: T.ink }}>{CARDS[r.key].short}</span>
                  <span style={{ color:
                    r.capped ? "#B0552F" :
                    r.voucher === "active" ? "#1F7A4D" :
                    r.voucher === "locked" ? "#B0552F" : T.sub }}>
                    {r.capped ? "Capped — " :
                     r.voucher === "active" ? "Voucher active — " :
                     r.voucher === "locked" ? "Voucher locked — " : ""}
                    {r.note}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------ VALUE vs SPEND CURVE ----------------------- */}
        <section className="mt-8">
          <h2 className="text-lg font-bold">Where the cliffs are</h2>
          <p className="text-[12px] mb-3" style={{ color: T.sub }}>
            Vouchers switch on at £10k, £15k and £20k; capped cashback flattens out. Solid lines are Avios cards, dashed are cash. The gold marker is you.
          </p>
          <div className="rounded-2xl p-4" style={{ background: T.panel, border: `1px solid ${T.line}` }}>
            <ResponsiveContainer width="100%" height={250}>
              <LineChart data={curve} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
                <CartesianGrid stroke="#E7E2D4" strokeDasharray="2 6" vertical={false} />
                <XAxis dataKey="spend" tickFormatter={kFmt} ticks={[5000, 10000, 15000, 20000, 30000, 40000]}
                  tick={{ fill: T.sub, fontSize: 10, fontFamily: "IBM Plex Mono" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => "£" + v} width={48}
                  tick={{ fill: T.sub, fontSize: 10, fontFamily: "IBM Plex Mono" }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: "#FFFFFF", border: `1px solid ${T.line}`, borderRadius: 10, fontFamily: "IBM Plex Mono", fontSize: 12, color: T.ink }}
                  labelStyle={{ color: T.ink, fontWeight: 600 }}
                  labelFormatter={(v) => "Spend " + gbp(v)}
                  formatter={(v, name) => [gbp(v) + "/yr", CARDS[name].short]} />
                <ReferenceLine x={spend} stroke={T.gold} strokeDasharray="4 4"
                  label={{ value: "you", fill: T.gold, fontSize: 11, fontFamily: "IBM Plex Mono", position: "top" }} />
                {ORDER.map((k) => (
                  <Line key={k} type="stepAfter" dataKey={k} stroke={CARDS[k].color}
                    strokeWidth={k === winner.key ? 2.75 : 1.8}
                    strokeDasharray={CARDS[k].cashRate ? "5 4" : undefined}
                    dot={false} strokeOpacity={k === winner.key ? 1 : 0.85} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
              {ORDER.map((k) => (
                <span key={k} className="mono text-[10px] flex items-center gap-1.5" style={{ color: T.ink }}>
                  <span className="w-3 h-[2px] inline-block" style={{ background: CARDS[k].color }} />{CARDS[k].short}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* --------------------------- FEE BREAKDOWN --------------------------- */}
        <section className="mt-8">
          <h2 className="text-lg font-bold">Does the annual fee earn its keep?</h2>
          <p className="text-[12px] mb-3" style={{ color: T.sub }}>
            Each paid card&rsquo;s value, split into plain Avios earnings and the extra the voucher adds — with the fee taken off the end. Compared against its fee-free sibling.
          </p>
          <div className="space-y-4">
            {[["bapp", "freeAmex"], ["bcPlus", "freeBC"]].map(([paidKey, freeKey]) => {
              const p = byKey[paidKey], f = byKey[freeKey], card = CARDS[paidKey];
              const delta = p.net - f.net;
              const worth = delta > 0;
              const w = (v) => Math.max(0, (v / maxGross) * 100);
              return (
                <div key={paidKey} className="rounded-2xl p-4" style={{ background: T.panel, border: `1px solid ${T.line}` }}>
                  <div className="flex justify-between items-baseline">
                    <div className="font-bold">{card.name}</div>
                    <div className="mono text-xs" style={{ color: T.sub }}>fee {gbp(card.fee)}/yr</div>
                  </div>

                  {/* gross bar: base + voucher uplift */}
                  <div className="mt-3 h-5 rounded-md overflow-hidden flex" style={{ background: T.track }}>
                    <div style={{ width: w(p.base) + "%", background: card.color, opacity: 0.45 }} />
                    <div style={{ width: w(p.uplift) + "%", background: card.color }} />
                  </div>
                  {/* fee bar */}
                  <div className="mt-1 h-2 rounded-md overflow-hidden" style={{ background: T.track }}>
                    <div style={{ width: w(p.fee) + "%", background: T.red }} className="h-full rounded-md" />
                  </div>

                  <div className="mono text-[11px] mt-2 flex flex-wrap gap-x-4 gap-y-1" style={{ color: T.ink }}>
                    <span><span style={{ color: card.color, opacity: 0.55 }}>■</span> Avios earnings {gbp(p.base)}</span>
                    <span><span style={{ color: card.color }}>■</span> voucher adds {gbp(p.uplift)}</span>
                    <span><span style={{ color: T.red }}>■</span> fee −{gbp(p.fee)}</span>
                    <span className="font-semibold">= {gbp(p.net)}/yr</span>
                  </div>

                  <div className="mt-3 rounded-lg px-3 py-2 text-[13px]"
                    style={{
                      background: worth ? "#E4F2EB" : "#F6E5E0",
                      border: `1px solid ${worth ? "#9CC8B4" : "#D8A294"}`,
                      color: worth ? "#1F5C44" : "#7A3A2C",
                    }}>
                    {worth
                      ? <>Worth it: beats the {CARDS[freeKey].name} by <span className="mono font-semibold">{gbp(delta)}/yr</span>{p.voucher === "active" && p.tripYears ? <> — you&rsquo;ll pay ~{gbp(card.fee * Math.max(p.tripYears, 1))} in fees per redemption it funds.</> : "."}</>
                      : <>Not worth it here: the {CARDS[freeKey].name} comes out <span className="mono font-semibold">{gbp(-delta)}/yr</span> ahead. {p.voucher === "locked" ? "The fee buys you 0.5 extra Avios/£ but no voucher at this spend." : p.voucher === "offtarget" || p.voucher === "swap" ? "The voucher does nothing for economy redemptions." : ""}</>}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] mt-3 leading-relaxed" style={{ color: T.sub }}>
            A fresh voucher issues every qualifying year, so expiry rarely bites — the real cost of slow earning is paying the fee in years you can&rsquo;t redeem. Avios themselves don&rsquo;t expire while your account stays active.
          </p>
        </section>

        {/* ----------------------------- ASSUMPTIONS ---------------------------- */}
        <section className="mt-8">
          <button onClick={() => setShowTerms(!showTerms)}
            className="w-full text-left rounded-2xl px-4 py-3 text-sm font-semibold"
            style={{ background: T.panel, border: `1px solid ${T.line}`, color: T.ink }}>
            {showTerms ? "▾" : "▸"} Card terms &amp; assumptions
          </button>
          {showTerms && (
            <div className="rounded-2xl mt-2 p-4 text-[12px] leading-relaxed" style={{ background: T.panel, border: `1px solid ${T.line}`, color: T.sub }}>
              <div className="space-y-1.5">
                {ORDER.map((k) => (
                  <div key={k} className="flex gap-2">
                    <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: CARDS[k].color }} />
                    <span><span className="font-semibold" style={{ color: T.ink }}>{CARDS[k].name}.</span> {CARDS[k].terms}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 pt-3" style={{ borderTop: `1px solid ${T.line}` }}>
                Avios valued from your LHR⇄HKG return fares: economy {(straightVal("econ") * 100).toFixed(2)}p, premium economy {(straightVal("pe") * 100).toFixed(2)}p, business {(straightVal("biz") * 100).toFixed(2)}p per Avios — doubling with an Amex 2-4-1 / solo-50% voucher, and reaching {(BC_BOOST.biz * 100).toFixed(2)}p in business via the Barclaycard upgrade. Steady-state model: sign-up bonuses excluded, one voucher per year, surplus Avios redeem at the straight rate, full taxes paid in cash ({gbp(FARES[cabin].tax)} per person per return in {FARES[cabin].label.toLowerCase()}). Cashback caps use the editable monthly figures above — defaults are illustrative. Chase&rsquo;s 2% applies only to its designated categories but is shown as if every pound qualified — treat it as a ceiling. Reward-seat availability and devaluations are not modelled. Terms checked June 2026 — not financial advice.
              </div>
            </div>
          )}
        </section>

        <footer className="mono text-[10px] text-center mt-10 tracking-widest uppercase" style={{ color: T.faint }}>
          LHR ⇄ HKG · one card to rule the route
        </footer>
      </div>
    </div>
  );
}
