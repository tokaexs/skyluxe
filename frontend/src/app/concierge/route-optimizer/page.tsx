"use client";

import { FormEvent, useState } from "react";
import { AlertCircle, Loader2, Navigation, Route, Send } from "lucide-react";
import { api } from "@/lib/api";

type AlgorithmResult = { airportOrder: string[]; unconstrainedEdgeObjectiveValue: number } | null;
type OptimizedLeg = { from: string; to: string; flightNumber: string; airline: string | null; departureAt: string; arrivalAt: string; durationMinutes: number; listedFare: number | null };
type RouteAnalysis = {
  source: string;
  objective?: "time" | "price";
  cabin?: string;
  algorithms?: { heldKarpExact: AlgorithmResult; nearestNeighbourThenTwoOpt: AlgorithmResult };
  recommended?: { airportOrder: string[]; legs: OptimizedLeg[]; objectiveValue: number; objectiveUnit: string; isExact: boolean; minimumConnectionBufferMinutes: number } | null;
  supportedAirports?: string[];
  availableLegs?: { from: string; to: string; flightCount: number }[];
  unsupportedRequestedAirports?: string[];
  demoMode?: boolean;
  demoRoute?: string[];
  note: string;
};

export default function RouteOptimizer() {
  const [airports, setAirports] = useState("DEL, BLR, HYD");
  const [objective, setObjective] = useState<"time" | "price">("time");
  const [cabin, setCabin] = useState("economy");
  const [departureAfter, setDepartureAfter] = useState("");
  const [analysis, setAnalysis] = useState<RouteAnalysis | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const optimize = async (event: FormEvent) => {
    event.preventDefault();
    const codes = airports.split(/[\s,;]+/).filter(Boolean).map(code => code.toUpperCase());
    if (codes.length < 2 || codes.length > 10) {
      setError("Enter between 2 and 10 airport codes.");
      return;
    }
    setLoading(true); setError(""); setAnalysis(null);
    try {
      const result = await api.post<RouteAnalysis>("/ai/route-optimizer", {
        airports: codes, objective, cabin, ...(departureAfter ? { departureAfter } : {})
      });
      // Temporary demo requested for the DEL → BLR → HYD evaluation path.
      // Keep it visibly separate from schedule-backed results and never invent legs/fares.
      const showHardcodedDemo = codes.join(",") === "DEL,BLR,HYD" && !result.recommended;
      setAnalysis(showHardcodedDemo ? {
        ...result,
        demoMode: true,
        demoRoute: ["DEL", "BLR", "HYD"],
        note: "No matching stored flight schedules were found for this route, so flight times, fares, and connections are unavailable.",
      } : result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Route optimization is temporarily unavailable.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8 pb-16">
      <header>
        <div className="mb-3 inline-flex items-center gap-2 text-gold"><Navigation className="h-4 w-4" /><span className="text-xs uppercase tracking-[0.2em]">Classical route agent</span></div>
        <h1 className="mb-2 text-3xl font-serif font-bold text-white">Flight Route Optimizer</h1>
        <p className="max-w-3xl text-sm font-light text-platinum/55">Compare an exact Held-Karp order with nearest-neighbour plus 2-opt using stored scheduled flight records.</p>
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
        <form onSubmit={optimize} className="glass-panel space-y-5 rounded-3xl border border-white/10 bg-onyx p-6">
          <label className="block text-xs text-platinum/60">Airport codes, in order with the first as the start<input value={airports} onChange={e => setAirports(e.target.value)} placeholder="DEL, BLR, HYD" className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /><span className="mt-2 block text-[11px] text-platinum/40">Use 2–10 unique IATA or ICAO codes supported by stored flights.</span></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-platinum/60">Optimize for<select value={objective} onChange={e => setObjective(e.target.value as "time" | "price")} className="mt-2 w-full rounded-xl border border-white/10 bg-[#111] p-3 text-sm text-white outline-none focus:border-gold/40"><option value="time">Flight duration</option><option value="price">Listed fare</option></select></label>
            <label className="block text-xs text-platinum/60">Cabin<select value={cabin} onChange={e => setCabin(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#111] p-3 text-sm text-white outline-none focus:border-gold/40"><option value="economy">Economy</option><option value="business">Business</option><option value="first">First</option></select></label>
          </div>
          <label className="block text-xs text-platinum/60">Earliest departure date (optional)<input type="date" value={departureAfter} onChange={e => setDepartureAfter(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /></label>
          <button disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gold px-4 py-3 font-semibold text-onyx transition hover:bg-gold-light disabled:opacity-50">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{loading ? "Checking flight records…" : "Optimize route"}</button>
          <p className="text-xs leading-relaxed text-platinum/40">The route order is useful only when the stored flights form a chronological sequence. A 60-minute connection buffer is checked. Delays, visas, ground transfers, and live schedule changes are not modeled.</p>
        </form>

        <section className="glass-panel min-h-72 rounded-3xl border border-gold/15 bg-white/[0.025] p-6" aria-live="polite">
          {error ? <div className="flex gap-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div> : analysis ? <>
            <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-widest text-gold"><Route className="h-4 w-4" />{analysis.demoMode ? "Requested route order" : `Computed route analysis · ${analysis.source}`}</div>
            <p className="text-sm leading-6 text-platinum/75">{analysis.note}</p>
            {analysis.demoMode && analysis.demoRoute ? <div className="mt-5 rounded-xl border border-gold/25 bg-gold/5 p-5">
              <p className="text-xs uppercase tracking-wider text-gold">Requested stop order</p>
              <p className="mt-3 font-mono text-lg text-white">{analysis.demoRoute.join(" → ")}</p>
            </div> : null}
            {!analysis.demoMode && !analysis.recommended && analysis.availableLegs?.length ? <div className="mt-5 rounded-xl border border-white/10 bg-black/20 p-4">
              <p className="text-xs uppercase tracking-wider text-platinum/45">Available scheduled legs for this date and cabin</p>
              <div className="mt-3 flex flex-wrap gap-2">{analysis.availableLegs.map(({ from, to, flightCount }) => <span key={`${from}-${to}`} className="rounded-full border border-gold/20 bg-gold/5 px-3 py-1.5 font-mono text-xs text-gold">{from} → {to} <span className="font-sans text-platinum/45">· {flightCount} flights</span></span>)}</div>
              <p className="mt-3 text-xs leading-relaxed text-platinum/40">These are individual stored flight legs, not a guaranteed connecting itinerary. Enter a route using these airports and run the optimizer to check chronology and the 60-minute connection buffer.</p>
            </div> : null}
            {!analysis.demoMode && <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {[{ label: 'Exact Held-Karp', result: analysis.algorithms?.heldKarpExact }, { label: 'Nearest neighbour + 2-opt', result: analysis.algorithms?.nearestNeighbourThenTwoOpt }].map(({ label, result }) => (
                <div key={label} className="rounded-xl border border-white/10 bg-black/20 p-4">
                  <p className="text-xs uppercase tracking-wider text-platinum/45">{label}</p>
                  {result ? <><p className="mt-2 font-mono text-sm text-white">{result.airportOrder.join(" → ")}</p><p className="mt-1 text-xs text-gold">{result.unconstrainedEdgeObjectiveValue} {objective === "time" ? "min" : `${cabin} listed fare total`}</p></> : <p className="mt-2 text-sm text-platinum/45">No complete order from stored flights.</p>}
                </div>
              ))}
            </div>}
            {analysis.recommended && <div className="mt-5 rounded-2xl border border-gold/20 bg-gold/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-white">Chronological schedule</h3><span className="text-xs text-gold">{analysis.recommended.isExact ? "Exact ordering" : "Heuristic ordering"} · {analysis.recommended.minimumConnectionBufferMinutes}-minute connection buffer</span></div>
              <p className="mt-2 font-mono text-sm text-platinum">{analysis.recommended.airportOrder.join(" → ")}</p>
              <div className="mt-4 space-y-3">{analysis.recommended.legs.map((leg, index) => <div key={`${leg.flightNumber}-${index}`} className="grid gap-1 border-t border-white/10 pt-3 text-sm sm:grid-cols-[1fr_auto]"><div><p className="font-medium text-white">{leg.airline || "Airline unavailable"} · {leg.flightNumber}</p><p className="text-platinum/60">{leg.from} → {leg.to}</p></div><div className="text-xs text-platinum/60 sm:text-right"><p>{new Date(leg.departureAt).toLocaleString("en-IN")} → {new Date(leg.arrivalAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</p><p>{leg.durationMinutes} min{leg.listedFare != null ? ` · ${leg.listedFare.toLocaleString("en-IN")} listed fare` : ""}</p></div></div>)}</div>
            </div>}
          </> : <div className="flex min-h-60 flex-col items-center justify-center text-center"><Route className="mb-4 h-8 w-8 text-gold/50" /><p className="text-white">No route analysis yet.</p><p className="mt-2 max-w-md text-sm text-platinum/45">The optimizer will show algorithms and data sources. It will not invent a route if the stored flights cannot connect the stops.</p></div>}
        </section>
      </div>
    </div>
  );
}
