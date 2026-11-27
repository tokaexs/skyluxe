"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, Bot, CircleAlert, Clock3, RefreshCw, ShieldCheck, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { useSkyLuxeStore } from "@/store/skyluxeStore";

type Agent = {
  id: string;
  name: string;
  description: string;
  access: "member" | "administrator";
  executionPath: string;
  toolCount: number;
  availableToolCount: number;
  tools: string[];
};
type Workflow = {
  _id: string;
  agent: string;
  status: string;
  currentStep: number;
  pendingApprovalCount: number;
  toolCheckpoints: Array<{ step: number; tool: string; ok: boolean; durationMs: number; createdAt: string }>;
  intent?: string;
  selectedAgents?: string[];
  executionSteps?: Array<{ id: string; agent: string; tool: string; status: string; durationMs?: number; resultSummary?: string; error?: string }>;
  verification?: { status: string; findings: string[]; availability?: string; pricing?: string; responseStatus?: string };
  finalResponse?: string;
  providerGenerated?: boolean;
  failureCode?: string;
  startedAt: string;
  lastCheckpointAt: string;
  finishedAt?: string;
  createdAt: string;
};
type AgentResponse = { agents: Agent[]; provider: { name: string; configured: boolean }; routing: string };

const dateTime = (value?: string) => value ? new Date(value).toLocaleString() : "In progress";
const pretty = (value: string) => value.replaceAll("_", " ");

export default function AiControlPage() {
  const profile = useSkyLuxeStore(state => state.profile);
  const [agents, setAgents] = useState<AgentResponse | null>(null);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (profile?.role !== "admin") return;
    setLoading(true);
    setError("");
    try {
      const [agentData, runData] = await Promise.all([
        api.get<AgentResponse & { success: boolean }>("/ai/admin/agents"),
        api.get<{ success: boolean; workflows: Workflow[] }>("/ai/admin/workflows?limit=30"),
      ]);
      setAgents(agentData);
      setWorkflows(runData.workflows || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load AI operations.");
    } finally {
      setLoading(false);
    }
  }, [profile?.role]);

  useEffect(() => {
    if (profile?.role !== "admin") return;
    let mounted = true;
    Promise.all([
      api.get<AgentResponse & { success: boolean }>("/ai/admin/agents"),
      api.get<{ success: boolean; workflows: Workflow[] }>("/ai/admin/workflows?limit=30"),
    ]).then(([agentData, runData]) => {
      if (!mounted) return;
      setAgents(agentData);
      setWorkflows(runData.workflows || []);
    }).catch(cause => {
      if (mounted) setError(cause instanceof Error ? cause.message : "Could not load AI operations.");
    });
    return () => { mounted = false; };
  }, [profile?.role]);

  if (profile?.role !== "admin") {
    return <main className="mx-auto max-w-3xl px-6 py-20 text-center"><ShieldCheck className="mx-auto mb-4 h-8 w-8 text-gold" /><h1 className="font-serif text-3xl text-white">Administrator access required</h1><p className="mt-3 text-platinum/60">AI operations and execution traces are restricted to administrators.</p></main>;
  }

  const readyCount = agents?.agents.filter(agent => agent.executionPath === "registered" && agent.availableToolCount === agent.toolCount).length ?? 0;
  const activeCount = workflows.filter(run => run.status === "running").length;

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-5 py-8 lg:px-10">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="flex items-center gap-2 text-xs uppercase tracking-[0.24em] text-gold"><Activity className="h-4 w-4" /> AI operations</p>
          <h1 className="mt-3 font-serif text-4xl text-white">Agent Control Center</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-platinum/55">Live registry and persisted workflow traces. Readiness means a registered execution path and its declared tools are present; it does not represent model quality or provider uptime.</p>
        </div>
        <button onClick={() => void refresh()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-gold/35 px-4 py-3 text-sm text-gold transition hover:bg-gold/10 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
      </header>

      {error && <div role="alert" className="flex items-center gap-3 rounded-xl border border-red-400/25 bg-red-950/20 p-4 text-sm text-red-200"><CircleAlert className="h-5 w-5 shrink-0" />{error}</div>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Registered agents", agents?.agents.length ?? "—"],
          ["Complete tool paths", agents ? `${readyCount}/${agents.agents.length}` : "—"],
          ["Active workflows", activeCount],
          ["LLM provider", agents ? (agents.provider.configured ? "Configured" : "Not configured") : "—"],
        ].map(([label, value]) => <div key={String(label)} className="rounded-2xl border border-white/10 bg-white/[0.025] p-5"><p className="text-xs uppercase tracking-widest text-platinum/45">{label}</p><p className="mt-3 text-2xl text-white">{value}</p></div>)}
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-2"><Bot className="h-5 w-5 text-gold" /><h2 className="font-serif text-2xl text-white">Registered agent roles</h2><span className="ml-auto text-xs text-platinum/40">Routing: {agents?.routing || "—"}</span></div>
        {!agents && !error && <p className="text-sm text-platinum/50">Loading registered agents…</p>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {agents?.agents.map(agent => <article key={agent.id} className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
            <div className="flex items-start justify-between gap-3"><div><h3 className="text-lg text-white">{agent.name}</h3><p className="mt-1 text-[11px] uppercase tracking-wider text-platinum/40">{agent.id}</p></div><span className={`rounded-full border px-2.5 py-1 text-[10px] uppercase tracking-wide ${agent.availableToolCount === agent.toolCount ? "border-emerald-400/25 text-emerald-300" : "border-amber-400/25 text-amber-200"}`}>{agent.availableToolCount}/{agent.toolCount} tools</span></div>
            <p className="mt-4 text-sm leading-6 text-platinum/60">{agent.description}</p>
            <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-white/5 px-2.5 py-1 text-[10px] text-platinum/55">{agent.access} access</span><span className="rounded-full bg-white/5 px-2.5 py-1 text-[10px] text-platinum/55">{agent.executionPath}</span></div>
            <details className="mt-4 border-t border-white/10 pt-3"><summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-gold/80"><Wrench className="h-3.5 w-3.5" /> {agent.tools.length} connected tools</summary><div className="mt-3 flex flex-wrap gap-1.5">{agent.tools.map(tool => <span key={tool} className="rounded bg-black/30 px-2 py-1 font-mono text-[10px] text-platinum/55">{tool}</span>)}</div></details>
          </article>)}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-2"><Clock3 className="h-5 w-5 text-gold" /><h2 className="font-serif text-2xl text-white">Recent executions</h2></div>
        {workflows.length === 0 ? <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8 text-center text-sm text-platinum/50">No workflow records are available yet.</div> : <div className="overflow-hidden rounded-2xl border border-white/10">
          {workflows.map((run, index) => <article key={run._id} className={`grid gap-3 bg-white/[0.02] p-4 md:grid-cols-[1fr_auto] md:items-start ${index ? "border-t border-white/10" : ""}`}>
            <div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm text-white">{pretty(run.agent)}</h3><span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-gold">{pretty(run.status)}</span>{run.pendingApprovalCount > 0 && <span className="text-xs text-amber-200">{run.pendingApprovalCount} approval pending</span>}{run.verification && <span className="rounded-full border border-sky-300/20 px-2 py-0.5 text-[10px] uppercase text-sky-200">{pretty(run.verification.status)}</span>}</div><p className="mt-1 text-xs text-platinum/40">{run.intent ? `${pretty(run.intent)} · ` : ""}Started {dateTime(run.startedAt)} · Step {run.currentStep}</p>
              {!!run.selectedAgents?.length && <p className="mt-2 text-xs text-platinum/55">Delegated roles: {run.selectedAgents.map(pretty).join(" → ")}</p>}
              {!!run.executionSteps?.length && <div className="mt-3 space-y-2">{run.executionSteps.map(step => <div key={step.id} className="rounded-lg border border-white/10 bg-black/20 px-3 py-2"><div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-gold">{pretty(step.agent)}</span><span className="text-platinum/40">·</span><span className="font-mono text-platinum/70">{step.tool}</span><span className="ml-auto text-platinum/45">{pretty(step.status)}{step.durationMs !== undefined ? ` · ${step.durationMs} ms` : ""}</span></div>{step.resultSummary && <p className="mt-1 text-xs text-platinum/50">{step.resultSummary}</p>}{step.error && <p className="mt-1 text-xs text-red-300">{step.error}</p>}</div>)}</div>}
              {run.toolCheckpoints.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{run.toolCheckpoints.map((tool, i) => <span key={`${tool.step}-${tool.tool}-${i}`} className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${tool.ok ? "border-white/10 text-platinum/65" : "border-red-400/25 text-red-200"}`}>Step {tool.step}: {tool.tool} · {tool.ok ? `${tool.durationMs} ms` : "failed"}</span>)}</div>}
              {run.verification?.responseStatus && <p className="mt-2 text-xs text-sky-100/65">Response check: {pretty(run.verification.responseStatus)}</p>}
              {run.verification?.findings?.map((finding, i) => <p key={i} className="mt-2 text-xs text-sky-100/65">Verification: {finding}</p>)}
              {run.finalResponse && <details className="mt-3 rounded-lg border border-gold/15 bg-gold/[0.025] p-3"><summary className="cursor-pointer text-xs text-gold">Final response · {run.providerGenerated ? "LLM provider" : "verified deterministic"}</summary><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-platinum/70">{run.finalResponse}</p></details>}
              {run.failureCode && <p className="mt-2 text-xs text-red-300">Failure: {run.failureCode}</p>}
            </div><time className="text-xs text-platinum/35">Updated {dateTime(run.lastCheckpointAt)}</time>
          </article>)}
        </div>}
      </section>
    </main>
  );
}
