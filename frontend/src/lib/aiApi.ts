/**
 * Client for the Express AI agent backend (routes/ai.js).
 *
 *   POST {BASE}/api/v1/ai/chat     { message, conversationId? }
 *   POST {BASE}/api/v1/ai/approve  { conversationId, messageId }
 *   POST {BASE}/api/v1/ai/reject   { conversationId, messageId }
 *
 * Auth: the backend only accepts its own JWT (the `skyluxe_auth_token` cookie that
 * `getAuthToken()` already reads). Clerk session tokens are NOT accepted by Express,
 * so they are never sent here. If there is no backend JWT we fail locally with a
 * clear message instead of firing a request that can only return 401.
 *
 * This deliberately does not use `api.ts`: that client retries failed requests
 * against the relative /api/v1 Next routes, which must never happen for AI calls.
 */
import { getAuthToken } from "@/lib/api";

// NEXT_PUBLIC_* values are inlined at build time and must be read as literals.
// This is a public URL, never a secret.
export const AI_API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:5000"
).replace(/\/+$/, "");

const AI_PREFIX = "/api/v1/ai";
const REQUEST_TIMEOUT_MS = 90_000; // the agent may run several tool steps

/** Fields the backend may put in a proposal payload (charter and concierge proposals). */
export type ProposalPayload = {
  // propose_charter_request
  jetId?: string;
  passengers?: number;
  departure?: { city?: string; airport?: string; date?: string; time?: string };
  arrival?: { city?: string; airport?: string };
  specialRequests?: string;
  // propose_concierge_request
  type?: string;
  details?: string;
};

export type ApprovalProposal = {
  messageId: string;
  action: string;
  summary: string;
  payload: ProposalPayload;
  status: string;
};

/** Raw JSON the backend returns; every field is optional until checked. */
type ApiBody = {
  success?: boolean;
  code?: string;
  error?: string;
  message?: string;
  conversationId?: string;
  agent?: string;
  reply?: string;
  approvals?: ApprovalProposal[];
  interaction?: { question?: string; options?: string[] } | null;
  trace?: Array<{ step?: number; tool?: string; ok?: boolean; ms?: number }>;
  status?: string;
  requestId?: string;
};

export type ChatResult = {
  conversationId: string;
  agent: string;
  reply: string;
  approvals: ApprovalProposal[];
  interaction?: { question: string; options: string[] } | null;
  trace: Array<{ step: number; tool: string; ok: boolean; ms: number }>;
};

export type DecisionResult = {
  status: "approved" | "rejected";
  requestId?: string;
  message?: string;
};

export type AiErrorKind =
  | "no_session"
  | "unauthorized"
  | "rate_limited"
  | "not_found"
  | "not_configured"
  | "model_unsupported"
  | "unavailable"
  | "network"
  | "timeout"
  | "rejected" // the backend understood the request and refused it (validation / business rule)
  | "unknown";

export class AiApiError extends Error {
  kind: AiErrorKind;
  status?: number;
  /** True when the outcome is unknown or the request never completed, so trying again is reasonable. */
  retryable: boolean;

  constructor(kind: AiErrorKind, message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = "AiApiError";
    this.kind = kind;
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
  }
}

/** Normalise anything thrown into an AiApiError (never leaks stack traces to the UI). */
export function toAiError(err: unknown): AiApiError {
  if (err instanceof AiApiError) return err;
  return new AiApiError("unknown", "Something went wrong. Please try again.");
}

function fromResponse(status: number, body: ApiBody | null): AiApiError {
  const code: string | undefined = body?.code;
  const serverMessage: string | undefined =
    typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : undefined;

  if (code === "AI_NOT_CONFIGURED")
    return new AiApiError("not_configured", "The AI concierge isn't configured on the server yet. Please contact support.", { status });
  if (code === "AI_MODEL_UNSUPPORTED")
    return new AiApiError("model_unsupported", "The concierge's AI model doesn't support the tools it needs. Please contact support.", { status });
  if (code === "CHAT_RATE_LIMITED")
    return new AiApiError("rate_limited", "You’ve sent several messages in a short time. Please wait a minute, then try again.", { status, retryable: true });
  if (code === "AI_PROVIDER_RATE_LIMITED")
    return new AiApiError("rate_limited", "The AI provider is temporarily limiting requests. Please wait a moment and try again.", { status, retryable: true });
  if (status === 429)
    return new AiApiError("rate_limited", "The service is temporarily rate limited. Please wait a moment and try again.", { status, retryable: true });
  if (status === 401)
    return new AiApiError("unauthorized", "Your session has expired or is no longer valid. Please sign in again.", { status });
  if (status === 404)
    return new AiApiError("not_found", serverMessage || "That item is no longer available.", { status });
  if (status === 400 || status === 422)
    return new AiApiError("rejected", serverMessage || "That request could not be completed.", { status });
  if (status === 502 || status === 503)
    return new AiApiError("unavailable", "The concierge is temporarily unavailable. Please try again in a moment.", { status, retryable: true });
  return new AiApiError("unknown", "Something went wrong on our side. Please try again.", { status, retryable: status >= 500 });
}

/** True when a backend JWT is available for AI calls. */
export function hasBackendSession(): boolean {
  return Boolean(getAuthToken());
}

type CallOptions = {
  token?: string | null;
  signal?: AbortSignal;
  refreshToken?: () => Promise<string | null>;
};

async function post<T>(path: string, body: unknown, opts: CallOptions = {}): Promise<T> {
  let token = opts.token === undefined ? getAuthToken() : opts.token;
  if (!token && opts.refreshToken) token = await opts.refreshToken();
  if (!token) {
    throw new AiApiError(
      "no_session",
      "Your current sign-in isn't connected to the concierge service yet. Please sign in with your SkyLuxe account to chat with the AI."
    );
  }

  const request = async (authToken: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const abortFromCaller = () => controller.abort();
    opts.signal?.addEventListener("abort", abortFromCaller, { once: true });
    try {
      return await fetch(`${AI_API_BASE_URL}${AI_PREFIX}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", abortFromCaller);
    }
  };

  let res: Response;
  try {
    res = await request(token);
    if (res.status === 401 && opts.refreshToken) {
      const refreshedToken = await opts.refreshToken();
      if (refreshedToken && refreshedToken !== token) {
        token = refreshedToken;
        res = await request(token);
      }
    }
  } catch (e: unknown) {
    if ((e as { name?: string } | null)?.name === "AbortError") {
      throw new AiApiError("timeout", "The concierge took too long to respond. Please try again.", { retryable: true });
    }
    throw new AiApiError(
      "network",
      "Can't reach the SkyLuxe server. Please check your connection and try again.",
      { retryable: true }
    );
  }

  const data = (await res.json().catch(() => null)) as ApiBody | null;
  if (!res.ok || !data || data.success === false) throw fromResponse(res.status, data);
  return data as T;
}

export async function sendChatMessage(
  args: { message: string; conversationId?: string | null },
  opts?: CallOptions
): Promise<ChatResult> {
  // First message omits conversationId; the backend keeps the history itself.
  const body: { message: string; conversationId?: string } = { message: args.message };
  if (args.conversationId) body.conversationId = args.conversationId;

  const data = await post<ApiBody>("/chat", body, opts);
  return {
    conversationId: String(data.conversationId),
    agent: String(data.agent ?? "concierge"),
    reply: String(data.reply ?? ""),
    approvals: Array.isArray(data.approvals) ? data.approvals : [],
    interaction: data.interaction && Array.isArray(data.interaction.options)
      ? { question: String(data.interaction.question ?? "Choose an option"), options: data.interaction.options.map(String) }
      : null,
    trace: Array.isArray(data.trace) ? data.trace.map(item => ({ step: Number(item.step || 0), tool: String(item.tool || ''), ok: Boolean(item.ok), ms: Number(item.ms || 0) })) : [],
  };
}

async function decide(
  decision: "approve" | "reject",
  args: { conversationId: string; messageId: string },
  opts?: CallOptions
): Promise<DecisionResult> {
  const data = await post<ApiBody>(`/${decision}`, args, opts);
  return {
    status: data.status === "rejected" ? "rejected" : "approved",
    requestId: data.requestId,
    message: data.message,
  };
}

export const approveProposal = (args: { conversationId: string; messageId: string }, opts?: CallOptions) =>
  decide("approve", args, opts);

export const rejectProposal = (args: { conversationId: string; messageId: string }, opts?: CallOptions) =>
  decide("reject", args, opts);
