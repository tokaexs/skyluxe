"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { AlertCircle, BookOpen, Database, FileText, LoaderCircle, Search, ShieldCheck, Trash2, UploadCloud } from "lucide-react";
import { api, getAuthToken } from "@/lib/api";
import { useSkyLuxeStore } from "@/store/skyluxeStore";

type KnowledgeDocument = {
  id: string; source_key: string; title: string; filename: string; media_type: string;
  version: number; access_scope: "public" | "admin"; status: string;
  embedding_status: "indexed" | "lexical_only"; created_at: string; chunk_count: number;
};
type Evidence = {
  text: string; page: number | null; section: string | null; retrieval_methods: string[];
  citation: { title: string; source_key: string; version: number };
};
type GroundedAnswer = {
  status: string; answer: string | null; message: string;
  citations: Array<{ chunk_id: string; title: string; source_key: string; version: number; page: number | null; section: string | null }>;
};
type KnowledgeHealth = { status: string; database: string; upload_scanner: string; embedding_provider: string };

export default function KnowledgeCenterPage() {
  const profile = useSkyLuxeStore(state => state.profile);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [health, setHealth] = useState<KnowledgeHealth | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Evidence[]>([]);
  const [groundedAnswer, setGroundedAnswer] = useState<GroundedAnswer | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [sourceKey, setSourceKey] = useState("");
  const [scope, setScope] = useState<"admin" | "public">("admin");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadDocuments = useCallback(async () => {
    if (profile?.role !== "admin") return;
    try {
      const response = await api.get<{ documents: KnowledgeDocument[] }>("/knowledge/documents");
      setDocuments(response.documents || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the document index.");
    }
  }, [profile?.role]);

  const loadHealth = useCallback(async () => {
    if (profile?.role !== "admin") return;
    try {
      const response = await api.get<KnowledgeHealth>("/knowledge/health");
      setHealth(response);
    } catch {
      setHealth(null);
    }
  }, [profile?.role]);

  useEffect(() => { void loadDocuments(); void loadHealth(); }, [loadDocuments, loadHealth]);

  async function migrateIndex() {
    setBusy("migrate"); setNotice(""); setError("");
    try {
      const response = await api.post<{ status: string }>("/knowledge/migrate", {});
      setNotice(`Knowledge index ${response.status}.`);
      await loadDocuments();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the knowledge index.");
    } finally { setBusy(""); }
  }

  async function submitDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!file) { setError("Choose an approved document first."); return; }
    setBusy("upload"); setNotice(""); setError("");
    const data = new FormData();
    data.set("file", file);
    data.set("title", title.trim() || file.name);
    data.set("sourceKey", sourceKey.trim() || file.name);
    data.set("accessScope", scope);
    try {
      const token = getAuthToken();
      const response = await fetch("/api/v1/knowledge/documents", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: data,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || body.message || `Upload failed (${response.status}).`);
      setNotice(`${body.document?.title || file.name} indexed as version ${body.document?.version || 1} with ${body.chunk_count || 0} evidence chunks (${body.document?.embedding_status || "unknown"}).`);
      setFile(null); setTitle(""); setSourceKey("");
      form.reset();
      await loadDocuments();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not index this document.");
    } finally { setBusy(""); }
  }

  async function searchKnowledge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("search"); setNotice(""); setError(""); setResults([]); setGroundedAnswer(null);
    try {
      const response = await api.post<{ results: Evidence[]; retrieval: string; message: string }>("/knowledge/search", { query, limit: 8 });
      setResults(response.results || []);
      setNotice(`${response.message} Retrieval mode: ${response.retrieval}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Knowledge search is unavailable.");
    } finally { setBusy(""); }
  }

  async function askKnowledge() {
    setBusy("ask"); setNotice(""); setError(""); setResults([]); setGroundedAnswer(null);
    try {
      const response = await api.post<GroundedAnswer & { evidence: Evidence[]; retrieval: string }>("/knowledge/ask", { query, limit: 8 });
      setGroundedAnswer(response);
      setResults(response.evidence || []);
      setNotice(`${response.message} Retrieval mode: ${response.retrieval}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Grounded answer service is unavailable.");
    } finally { setBusy(""); }
  }

  async function deleteDocument(document: KnowledgeDocument) {
    setBusy(document.id); setNotice(""); setError("");
    try {
      await api.delete(`/knowledge/documents/${encodeURIComponent(document.id)}`);
      setNotice(`${document.title} and its indexed chunks were deleted.`);
      await loadDocuments();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the document.");
    } finally { setBusy(""); }
  }

  return (
    <main className="min-h-screen space-y-7 bg-onyx p-6 text-white lg:p-10">
      <header className="rounded-3xl border border-gold/20 bg-gradient-to-br from-gold/10 via-white/[0.03] to-transparent p-7 lg:p-9">
        <div className="flex items-center gap-3 text-xs uppercase tracking-[0.2em] text-gold"><BookOpen className="h-4 w-4" /> ORACLE · Knowledge Center</div>
        <h1 className="mt-3 font-serif text-3xl lg:text-4xl">Verified knowledge, with sources</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-platinum/60">Search approved reference documents and inspect the exact excerpts behind each result. This center returns cited evidence; it does not generate an answer or verify the truth of an uploaded document.</p>
      </header>

      {error && <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-400/25 bg-red-400/5 p-4 text-sm text-red-100"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-300/20 bg-emerald-300/5 p-4 text-sm text-emerald-100">{notice}</div>}

      <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <form onSubmit={searchKnowledge} className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
          <div className="flex items-center gap-2"><Search className="h-4 w-4 text-gold" /><h2 className="font-serif text-xl">Search the knowledge index</h2></div>
          <label className="block text-xs text-platinum/55">Question or keywords
            <textarea value={query} onChange={event => setQuery(event.target.value)} minLength={2} maxLength={500} required rows={3} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white outline-none focus:border-gold/50" placeholder="Search approved policies, manuals, or aircraft references" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy === "search" || busy === "ask"} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-onyx disabled:opacity-60"><Search className="h-4 w-4" />{busy === "search" ? "Searching…" : "Search sources"}</button>
            <button type="button" onClick={() => void askKnowledge()} disabled={busy === "search" || busy === "ask" || query.trim().length < 2} className="inline-flex items-center gap-2 rounded-lg border border-gold/30 px-4 py-2.5 text-sm text-gold disabled:opacity-60">{busy === "ask" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}{busy === "ask" ? "Consulting sources…" : "Ask with citations"}</button>
          </div>
          {groundedAnswer?.answer && <article className="rounded-xl border border-gold/20 bg-gold/[0.04] p-4">
            <h3 className="text-xs uppercase tracking-wider text-gold">Grounded response</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-platinum/90">{groundedAnswer.answer}</p>
            <div className="mt-3 flex flex-wrap gap-2">{groundedAnswer.citations.map(citation => <span key={citation.chunk_id} className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] text-gold">{citation.title} · v{citation.version}{citation.page ? ` · p.${citation.page}` : ""}{citation.section ? ` · ${citation.section}` : ""}</span>)}</div>
          </article>}
          {results.length > 0 && <div className="space-y-3 border-t border-white/10 pt-4">
            {results.map(item => <article key={item.citation.source_key + item.citation.version + item.text.slice(0, 20)} className="rounded-xl border border-white/10 bg-black/20 p-4">
              <p className="whitespace-pre-wrap text-sm leading-6 text-platinum/85">{item.text}</p>
              <p className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-gold"><FileText className="h-3.5 w-3.5" />{item.citation.title} · v{item.citation.version}{item.page ? ` · page ${item.page}` : ""}{item.section ? ` · ${item.section}` : ""}</p>
              <p className="mt-1 text-[10px] text-platinum/35">Matched by {item.retrieval_methods.join(" + ")}</p>
            </article>)}
          </div>}
        </form>

        <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2"><UploadCloud className="h-4 w-4 text-gold" /><h2 className="font-serif text-xl">Approved document ingestion</h2></div>
            {profile?.role === "admin" && <button type="button" onClick={() => void migrateIndex()} disabled={busy === "migrate"} className="rounded-lg border border-gold/25 px-3 py-2 text-xs text-gold disabled:opacity-60">{busy === "migrate" ? "Preparing…" : "Prepare index"}</button>}
          </div>
          {profile?.role === "admin" ? <>
            <form onSubmit={submitDocument} className="space-y-3">
              <input value={title} onChange={event => setTitle(event.target.value)} maxLength={240} className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" placeholder="Document title" />
              <input value={sourceKey} onChange={event => setSourceKey(event.target.value)} maxLength={200} className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" placeholder="Source key (stable across revisions)" />
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <input type="file" accept=".pdf,.docx,.txt,.md,.csv,.json" onChange={event => setFile(event.target.files?.[0] || null)} required className="min-w-0 rounded-lg border border-white/10 bg-black/30 p-2 text-xs text-platinum/70 file:mr-3 file:rounded file:border-0 file:bg-gold/15 file:px-3 file:py-2 file:text-gold" />
                <select value={scope} onChange={event => setScope(event.target.value as "admin" | "public")} className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm"><option value="admin">Admin only</option><option value="public">Member accessible</option></select>
              </div>
              <button disabled={busy === "upload" || health?.upload_scanner !== "configured"} className="inline-flex items-center gap-2 rounded-lg border border-gold/30 px-4 py-2.5 text-sm text-gold disabled:opacity-60"><UploadCloud className="h-4 w-4" />{busy === "upload" ? "Indexing…" : health?.upload_scanner === "configured" ? "Upload and index" : "Upload scanning unavailable"}</button>
            </form>
            <div className="flex items-start gap-2 rounded-xl border border-amber-300/15 bg-amber-200/[0.03] p-3 text-xs leading-5 text-amber-100/80"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />{health?.upload_scanner === "configured" ? "Scanner is configured; the service checks daemon availability when each upload is scanned. Upload only approved, non-customer reference documents." : "Uploads are disabled until a private ClamAV scanner is configured and the service health check reports it. Existing indexed documents remain searchable."} If embeddings are enabled, document text is sent to the configured embedding provider.</div>
          </> : <p className="text-sm text-platinum/55">Document upload and index management require administrator access. Public-scope documents can still be searched above.</p>}
        </section>
      </section>

      {profile?.role === "admin" && <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
        <div className="mb-4 flex items-center gap-2"><Database className="h-4 w-4 text-gold" /><h2 className="font-serif text-xl">Indexed documents</h2><span className="text-xs text-platinum/40">{documents.length}</span></div>
        {documents.length ? <div className="space-y-2">{documents.map(document => <article key={document.id} className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0"><p className="truncate text-sm text-white">{document.title} <span className="text-platinum/40">v{document.version}</span></p><p className="mt-1 text-xs text-platinum/45">{document.filename} · {document.access_scope} · {document.chunk_count} chunks · {document.embedding_status.replace("_", " ")}</p></div>
          <button type="button" onClick={() => void deleteDocument(document)} disabled={busy === document.id} className="inline-flex shrink-0 items-center gap-2 self-start rounded-lg border border-red-300/15 px-3 py-2 text-xs text-red-200/70 hover:text-red-100 disabled:opacity-50 sm:self-auto"><Trash2 className="h-3.5 w-3.5" />{busy === document.id ? "Deleting…" : "Delete"}</button>
        </article>)}</div> : <p className="text-sm text-platinum/45">No documents are indexed. Prepare the index before uploading.</p>}
      </section>}
      <p className="text-xs text-platinum/35">Access is enforced by the backend. Search excerpts are evidence, not operational availability, customer records, or a booking confirmation.</p>
    </main>
  );
}
