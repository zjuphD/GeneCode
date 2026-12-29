import { tr } from "../i18n/messages";
import { workBuddyQuote, type PinnedReference } from "./workBuddyReference";

// Only the native ui:// resource may address the conversation. An ordinary
// browser tab, including a Codex localhost panel, cannot attach to a draft.
export function isCodexPanel(): boolean {
  return typeof document !== "undefined" &&
    Boolean(document.head.querySelector('meta[name="genecode-host"][content="codex"]'));
}

export function codexQuote(reference: PinnedReference) {
  const { text } = workBuddyQuote(reference).content[0]!;
  const title = text.split("\n", 1)[0]!;
  return {
    content: [{
      type: "text" as const,
      text,
      annotations: { audience: ["user" as const, "assistant" as const] },
      _meta: {
        "openai/title": title,
        "openai/description": tr("GeneCode 引用选区 · ") + reference.versionId,
      },
    }],
  };
}

// A resolved RPC without an update ID does not prove that context was attached.
export function codexUpdateId(meta: unknown): string | null {
  if (typeof meta !== "object" || !meta) return null;
  const entry = (meta as Record<string, unknown>)["openai/modelContext"];
  if (!entry || typeof entry !== "object") return null;
  const id = (entry as Record<string, unknown>).updateId;
  return typeof id === "string" && id.trim() ? id : null;
}
