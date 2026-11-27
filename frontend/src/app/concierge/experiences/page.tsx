"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { approveProposal, rejectProposal, sendChatMessage, toAiError, type ApprovalProposal } from "@/lib/aiApi";
import { useAuth } from "@/context/AuthContext";

type TraceItem = { step: number; tool: string; ok: boolean; ms: number };

export default function LuxuryExperiences() {
  const { refreshBackendToken } = useAuth();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [choices, setChoices] = useState<string[]>([]);
  const [proposal, setProposal] = useState<ApprovalProposal | null>(null);
  const [proposalStatus, setProposalStatus] = useState("");
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const send = async (message: string, continueConversation = false) => {
    setLoading(true); setError(""); setChoices([]); setProposal(null); setProposalStatus("");
    try {
      const result = await sendChatMessage({ message, conversationId: continueConversation ? conversationId : null }, { refreshToken: refreshBackendToken });
      setConversationId(result.conversationId); setReply(result.reply); setChoices(result.interaction?.options || []); setTrace(result.trace); setProposal(result.approvals[0] || null);
    } catch (err) { setError(toAiError(err).message); }
    finally { setLoading(false); }
  };

  const begin = () => {
    setConversationId(null);
    void send("Use the Experiences and Lounge Concierge. Personalize using my saved preferences. Ask one multiple-choice question at a time to learn what service I want, when, where, and for how many people. Do not invent partner listings or availability. Once you have enough detail, prepare a concierge request for my explicit approval.");
  };

  const decide = async (decision: "approve" | "reject") => {
    if (!proposal || !conversationId) return;
    setLoading(true); setError("");
    try {
      const fn = decision === "approve" ? approveProposal : rejectProposal;
      const result = await fn({ conversationId, messageId: proposal.messageId }, { refreshToken: refreshBackendToken });
      setProposalStatus(result.status === "approved" ? "Submitted to the concierge team." : "Request dismissed.");
    } catch (err) { setError(toAiError(err).message); }
    finally { setLoading(false); }
  };

  return (
    <div className="space-y-8 pb-16">
      <header>
        <div className="mb-3 inline-flex items-center gap-2 text-gold"><Sparkles className="h-4 w-4" /><span className="text-xs uppercase tracking-[0.2em]">SkyLuxe Agent</span></div>
        <h1 className="mb-2 text-3xl font-serif font-bold text-white">Experiences and Lounge Concierge</h1>
        <p className="max-w-3xl text-sm font-light text-platinum/55">Get preference-aware planning and send a concierge request for approval. SkyLuxe has no verified experience or lounge catalog in this view.</p>
      </header>
      {!reply && <button disabled={loading} onClick={begin} className="flex items-center gap-2 rounded-xl bg-gold px-5 py-3 font-semibold text-onyx hover:bg-gold-light disabled:opacity-50">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Start planning</button>}
      <section className="glass-panel min-h-72 rounded-3xl border border-gold/15 bg-white/[0.025] p-6" aria-live="polite">
        {error && <div className="mb-4 flex gap-3 text-sm text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
        {reply ? <>
          <p className="whitespace-pre-wrap text-sm leading-7 text-platinum/80">{reply}</p>
          {choices.length > 0 && <div className="mt-5 flex flex-wrap gap-2">{choices.map(choice => <button key={choice} disabled={loading} onClick={() => void send(choice, true)} className="rounded-xl border border-gold/30 bg-gold/5 px-4 py-2 text-sm text-white hover:bg-gold/15 disabled:opacity-50">{choice}</button>)}</div>}
          {proposal && !proposalStatus && <div className="mt-5 rounded-2xl border border-gold/25 bg-black/25 p-4"><p className="text-xs uppercase tracking-widest text-gold">Request for your approval</p><p className="mt-2 text-sm text-white">{proposal.summary}</p><div className="mt-4 flex gap-3"><button disabled={loading} onClick={() => void decide("approve")} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-onyx disabled:opacity-50">Approve request</button><button disabled={loading} onClick={() => void decide("reject")} className="rounded-lg border border-white/15 px-4 py-2 text-sm text-platinum disabled:opacity-50">Dismiss</button></div></div>}
          {proposalStatus && <p className="mt-5 flex items-center gap-2 text-sm text-green-200"><CheckCircle2 className="h-4 w-4" />{proposalStatus}</p>}
          {trace.length > 0 && <details className="mt-5 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-platinum/60"><summary className="cursor-pointer text-gold">Agent trace · {trace.length} tool{trace.length === 1 ? "" : "s"}</summary><ul className="mt-2 space-y-1 font-mono">{trace.map((item, index) => <li key={`${item.step}-${item.tool}-${index}`} className="flex justify-between gap-4"><span>{item.tool} · {item.ok ? "ok" : "unavailable"}</span><span>{item.ms} ms</span></li>)}</ul></details>}
          <button disabled={loading} onClick={begin} className="mt-6 text-xs text-platinum/45 underline decoration-white/20 underline-offset-4 hover:text-gold">Start a new request</button>
        </> : <p className="py-20 text-center text-sm text-platinum/45">The concierge will ask one question at a time and prepare a request only after collecting the needed details.</p>}
      </section>
    </div>
  );
}
