"use client";

import { FormEvent, useState } from "react";
import { AlertCircle, Compass, Loader2, Send, Sparkles } from "lucide-react";
import { sendChatMessage, toAiError } from "@/lib/aiApi";
import { useAuth } from "@/context/AuthContext";

type TraceItem = { step: number; tool: string; ok: boolean; ms: number };

export default function DestinationIntelligence() {
  const { refreshBackendToken } = useAuth();
  const [origin, setOrigin] = useState("");
  const [reply, setReply] = useState("");
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const findDestinations = async (event: FormEvent) => {
    event.preventDefault(); setLoading(true); setError("");
    try {
      const prompt = `Use the Destination Intelligence agent to list future scheduled destinations${origin.trim() ? ` from ${origin.trim()}` : ""}. Compare the actual list with my own saved passport stamps and favorites where possible. Do not add editorial facts or experiences not found in connected sources.`;
      const result = await sendChatMessage({ message: prompt }, { refreshToken: refreshBackendToken });
      setReply(result.reply); setTrace(result.trace);
    } catch (err) { setError(toAiError(err).message); }
    finally { setLoading(false); }
  };

  return (
    <div className="space-y-8 pb-16">
      <header>
        <div className="mb-3 inline-flex items-center gap-2 text-gold"><Sparkles className="h-4 w-4" /><span className="text-xs uppercase tracking-[0.2em]">SkyLuxe Agent</span></div>
        <h1 className="mb-2 text-3xl font-serif font-bold text-white">Destination Intelligence</h1>
        <p className="max-w-3xl text-sm font-light text-platinum/55">Explore destinations present in SkyLuxe’s upcoming scheduled-flight records and compare them with your saved passport preferences.</p>
      </header>
      <form onSubmit={findDestinations} className="glass-panel flex flex-col gap-4 rounded-3xl border border-white/10 bg-onyx p-6 sm:flex-row sm:items-end">
        <label className="flex-1 text-xs text-platinum/60">Origin airport (optional)<input value={origin} onChange={e => setOrigin(e.target.value)} placeholder="e.g. DEL" maxLength={4} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm uppercase text-white outline-none focus:border-gold/40" /></label>
        <button disabled={loading} className="flex items-center justify-center gap-2 rounded-xl bg-gold px-5 py-3 font-semibold text-onyx hover:bg-gold-light disabled:opacity-50">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{loading ? "Reading records…" : "Find destinations"}</button>
      </form>
      <section className="glass-panel min-h-72 rounded-3xl border border-gold/15 bg-white/[0.025] p-6" aria-live="polite">
        {error ? <div className="flex gap-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div> : reply ? <>
          <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-widest text-gold"><Compass className="h-4 w-4" />Recorded destinations</div>
          <p className="whitespace-pre-wrap text-sm leading-7 text-platinum/80">{reply}</p>
          {trace.length > 0 && <details className="mt-5 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-platinum/60"><summary className="cursor-pointer text-gold">Agent trace · {trace.length} tool{trace.length === 1 ? "" : "s"}</summary><ul className="mt-2 space-y-1 font-mono">{trace.map((item, index) => <li key={`${item.step}-${item.tool}-${index}`} className="flex justify-between gap-4"><span>{item.tool} · {item.ok ? "ok" : "unavailable"}</span><span>{item.ms} ms</span></li>)}</ul></details>}
        </> : <div className="flex min-h-56 flex-col items-center justify-center text-center"><Compass className="mb-4 h-8 w-8 text-gold/50" /><p className="text-white">No destination guide is connected.</p><p className="mt-2 max-w-lg text-sm text-platinum/45">The agent can show destinations present in stored future flights and compare them with your own passport data. It will not invent weather, hotel, restaurant, or local experience details.</p></div>}
      </section>
    </div>
  );
}
