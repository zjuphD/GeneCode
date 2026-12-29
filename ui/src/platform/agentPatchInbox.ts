/**
 * Receives sequence patches proposed by an embedding host (MCP App or legacy frame)
 * and reports outcomes back. Never applies on arrival — always goes through human
 * preview & confirmation inside the GeneCode editor.
 */

export type AgentPatchProposal = {
  requestId: string;
  patch: unknown;
};

export type PatchOutcomePayload = {
  requestId: string;
  status: "previewed" | "rejected" | "applied";
  detail?: string;
  errors?: string[];
  document?: unknown;
};

export const PENDING_PATCH_MESSAGE = "bioseeki:pending-patch";
export const PATCH_OUTCOME_MESSAGE = "bioseeki:patch-outcome";

const localProposalSubscribers = new Set<(proposal: AgentPatchProposal) => void>();
let outcomeInterceptor: ((outcome: PatchOutcomePayload) => void) | null = null;

export function isEmbedded(): boolean {
  return typeof window !== "undefined" && window.parent !== window;
}

function normalizeRequestId(raw: unknown): string {
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : "unknown";
}

/** Programmatically deliver a patch proposal (used by MCP App bridge). */
export function dispatchLocalAgentPatch(proposal: AgentPatchProposal): void {
  const normalized: AgentPatchProposal = {
    requestId: normalizeRequestId(proposal.requestId),
    patch: proposal.patch,
  };
  for (const listener of localProposalSubscribers) {
    listener(normalized);
  }
}

/** Register an interceptor for outbound patch outcomes (used by MCP App bridge). */
export function setPatchOutcomeInterceptor(
  fn: ((outcome: PatchOutcomePayload) => void) | null,
): void {
  outcomeInterceptor = fn;
}

export function listenForAgentPatches(
  onProposal: (proposal: AgentPatchProposal) => void,
): () => void {
  localProposalSubscribers.add(onProposal);
  if (typeof window === "undefined") {
    return () => { localProposalSubscribers.delete(onProposal); };
  }
  const handler = (event: MessageEvent) => {
    const data = event.data;
    if (typeof data !== "object" || data === null) return;
    const message = data as Record<string, unknown>;
    if (message.type !== PENDING_PATCH_MESSAGE) return;
    if (typeof message.patch !== "object" || message.patch === null) return;
    onProposal({ requestId: normalizeRequestId(message.requestId), patch: message.patch });
  };
  window.addEventListener("message", handler);
  return () => {
    localProposalSubscribers.delete(onProposal);
    window.removeEventListener("message", handler);
  };
}

export function notifyPatchOutcome(outcome: PatchOutcomePayload): void {
  if (outcomeInterceptor) {
    outcomeInterceptor(outcome);
    return;
  }
  if (typeof window === "undefined" || !isEmbedded()) return;
  window.parent.postMessage(
    {
      type: PATCH_OUTCOME_MESSAGE,
      requestId: outcome.requestId,
      status: outcome.status,
      detail: outcome.detail ?? "",
      errors: outcome.errors ?? [],
    },
    "*",
  );
}
