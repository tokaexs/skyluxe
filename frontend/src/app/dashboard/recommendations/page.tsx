"use client";

import { FormEvent, useState } from "react";
import { AlertCircle, Loader2, Plane, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { sendChatMessage, toAiError } from "@/lib/aiApi";
import { useAuth } from "@/context/AuthContext";

type TraceItem = { step: number; tool: string; ok: boolean; ms: number };

export default function AIRecommendations() {
  const { refreshBackendToken } = useAuth();
  const [origin, setOrigin] = useState("Delhi (DEL)");
  const [destination, setDestination] = useState("Bengaluru (BLR)");
  const [date, setDate] = useState("");
  const [passengers, setPassengers] = useState(1);
  const [cabin, setCabin] = useState("economy");
  const [budget, setBudget] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [agent, setAgent] = useState("");
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const ask = async (message: string, continueConversation = false) => {
    setLoading(true); setError(""); setChoices([]);
    try {
      const result = await sendChatMessage({ message, conversationId: continueConversation ? conversationId : null }, { refreshToken: refreshBackendToken });
      setConversationId(result.conversationId);
      setReply(result.reply);
      setAgent(result.agent);
      setTrace(result.trace);
      setChoices(result.interaction?.options || []);
    } catch (err) {
      setError(toAiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parts = [
      `Find and rank commercial flights from ${origin} to ${destination}`,
      date ? `on ${date}` : "for the earliest listed date",
      `for ${passengers} passenger${passengers === 1 ? "" : "s"} in ${cabin}`,
      budget ? `with a maximum fare budget of ${budget} per passenger` : "",
      "Use the SkyLuxe Flight Recommendation agent and explain the heuristic trade-offs. Do not book anything."
    ].filter(Boolean);
    setConversationId(null);
    void ask(parts.join(" "));
  };

  return (
    <div className="flex-1 space-y-8 pb-12">
      <header>
        <div className="mb-3 inline-flex items-center gap-2 text-gold"><Sparkles className="h-4 w-4" /><span className="text-xs uppercase tracking-[0.2em]">SkyLuxe Agent</span></div>
        <h1 className="mb-2 text-3xl font-serif font-bold text-white">Flight Recommendations</h1>
        <p className="max-w-3xl text-sm font-light text-platinum/55">Rank listed SkyLuxe commercial flights using fare, duration, seats, and—when available—your own booking history.</p>
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
        <form onSubmit={handleSubmit} className="glass-panel space-y-5 rounded-3xl border border-white/10 bg-onyx p-6">
          <div className="grid grid-cols-2 gap-3">
            <Field label="From" value={origin} onChange={setOrigin} placeholder="City or airport code" />
            <Field label="To" value={destination} onChange={setDestination} placeholder="City or airport code" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-platinum/60">Departure date <input type="date" value={date} onChange={e => setDate(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /></label>
            <label className="block text-xs text-platinum/60">Cabin <select value={cabin} onChange={e => setCabin(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#111] p-3 text-sm text-white outline-none focus:border-gold/40"><option value="economy">Economy</option><option value="business">Business</option><option value="first">First</option></select></label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-platinum/60">Passengers <input type="number" min={1} max={20} value={passengers} onChange={e => setPassengers(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /></label>
            <label className="block text-xs text-platinum/60">Max fare per passenger (optional) <input type="number" min={1} value={budget} onChange={e => setBudget(e.target.value)} placeholder="Any" className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /></label>
          </div>
          <button disabled={loading || !origin.trim() || !destination.trim()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gold px-4 py-3 font-semibold text-onyx transition hover:bg-gold-light disabled:opacity-50">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {loading ? "Searching listed flights…" : "Get recommendations"}
          </button>
          <p className="text-xs leading-relaxed text-platinum/40">The ranking is a deterministic heuristic, not a trained model or probability. Stored flights and fares may not reflect live supplier availability.</p>
        </form>

        <section className="glass-panel min-h-72 rounded-3xl border border-gold/15 bg-white/[0.025] p-6" aria-live="polite">
          {error ? <div className="flex gap-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div> : reply ? (
            <>
              <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-widest text-gold"><Plane className="h-4 w-4" />{agent.replaceAll("_", " ") || "Recommendation"}</div>
              <p className="whitespace-pre-wrap text-sm leading-7 text-platinum/80">{reply}</p>
              {choices.length > 0 && <div className="mt-5 flex flex-wrap gap-2">{choices.map(choice => <button key={choice} disabled={loading} onClick={() => void ask(choice, true)} className="rounded-xl border border-gold/30 bg-gold/5 px-4 py-2 text-sm text-white hover:bg-gold/15 disabled:opacity-50">{choice}</button>)}</div>}
              {trace.length > 0 && <details className="mt-5 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-platinum/60"><summary className="cursor-pointer text-gold">Agent trace · {trace.length} tool{trace.length === 1 ? "" : "s"}</summary><ul className="mt-2 space-y-1 font-mono">{trace.map((item, index) => <li key={`${item.step}-${item.tool}-${index}`} className="flex justify-between gap-4"><span>{item.tool} · {item.ok ? "ok" : "unavailable"}</span><span>{item.ms} ms</span></li>)}</ul></details>}
            </>
          ) : (
            <div className="flex min-h-60 flex-col items-center justify-center text-center"><Plane className="mb-4 h-8 w-8 text-gold/50" /><p className="text-white">Choose a route to start.</p><p className="mt-2 max-w-md text-sm text-platinum/45">The agent searches the records and shows its ranking reasons. It does not reserve or book a flight.</p></div>
          )}
          <Link href="/concierge" className="mt-6 inline-block text-xs text-platinum/40 underline decoration-white/20 underline-offset-4 hover:text-gold">Ask the SkyLuxe concierge instead</Link>
        </section>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="block text-xs text-platinum/60">{label}<input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-gold/40" /></label>;
}
