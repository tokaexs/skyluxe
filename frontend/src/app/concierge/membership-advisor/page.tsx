"use client";

import { useState } from "react";
import { AlertCircle, BadgeCheck, Loader2, Sparkles } from "lucide-react";
import { sendChatMessage, toAiError } from "@/lib/aiApi";
import { useAuth } from "@/context/AuthContext";

type TraceItem = { step: number; tool: string; ok: boolean; ms: number };

export default function MembershipAdvisor() {
  const { refreshBackendToken } = useAuth();
  const [reply, setReply] = useState("");
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const comparePlans = async () => {
    setLoading(true); setError("");
    try {
      const result = await sendChatMessage({ message: "Use the Membership Advisor to compare my current signed-in tier, points, wallet balance, and next configured membership plan. Show listed prices and benefits only; do not predict upgrade probability or subscribe me." }, { refreshToken: refreshBackendToken });
      setReply(result.reply); setTrace(result.trace);
    } catch (err) { setError(toAiError(err).message); }
    finally { setLoading(false); }
  };

  return (
    <div className="space-y-8 pb-16">
      <header>
        <div className="mb-3 inline-flex items-center gap-2 text-gold"><Sparkles className="h-4 w-4" /><span className="text-xs uppercase tracking-[0.2em]">SkyLuxe Agent</span></div>
        <h1 className="mb-2 text-3xl font-serif font-bold text-white">Membership Advisor</h1>
        <p className="max-w-3xl text-sm font-light text-platinum/55">Review current configured plans and compare them with your signed-in account. This advisor does not predict upgrades or change your membership.</p>
      </header>
      <button onClick={() => void comparePlans()} disabled={loading} className="flex items-center gap-2 rounded-xl bg-gold px-5 py-3 font-semibold text-onyx hover:bg-gold-light disabled:opacity-50">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <BadgeCheck className="h-4 w-4" />}{loading ? "Reading your plan…" : "Compare my membership"}</button>
      <section className="glass-panel min-h-72 rounded-3xl border border-gold/15 bg-white/[0.025] p-6" aria-live="polite">
        {error ? <div className="flex gap-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div> : reply ? <>
          <p className="whitespace-pre-wrap text-sm leading-7 text-platinum/80">{reply}</p>
          {trace.length > 0 && <details className="mt-5 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-platinum/60"><summary className="cursor-pointer text-gold">Agent trace · {trace.length} tool{trace.length === 1 ? "" : "s"}</summary><ul className="mt-2 space-y-1 font-mono">{trace.map((item, index) => <li key={`${item.step}-${item.tool}-${index}`} className="flex justify-between gap-4"><span>{item.tool} · {item.ok ? "ok" : "unavailable"}</span><span>{item.ms} ms</span></li>)}</ul></details>}
        </> : <p className="py-20 text-center text-sm text-platinum/45">Your tier, wallet balance and configured plan benefits will appear here after you request a comparison.</p>}
      </section>
    </div>
  );
}
