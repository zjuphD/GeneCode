/**
 * Result-candidate view model — the design result shape the deterministic
 * biology surfaces render.
 *
 * These two interfaces used to live in `responseTypes.ts` next to the removed
 * Agent conversation view models. They are the only part of that module the
 * surviving callers need: `validationMarkers`, `nodeLocate`,
 * `constructReviewModel`, `ConstructReview` and `PrimerExplanation` all read
 * these fields. Keeping them here lets the conversation layer go away without
 * changing the shapes those modules already consume.
 */

export interface SequenceRow {
  label: string;
  value: string;
}

export interface ResultCandidate {
  title: string | null;
  summary: string | null;
  forwardPrimer: string | null;
  reversePrimer: string | null;
  tmForward: number | null;
  tmReverse: number | null;
  gcForward: number | null;
  gcReverse: number | null;
  fullLengthForward: number | null;
  fullLengthReverse: number | null;
  insertLength: number | null;
  tmDelta: number | null;
  crossDimer: boolean | null;
  annealTemp: number | null;
  extensionSec: number | null;
  /** Binding positions (0-based half-open) for write-back to editor. */
  bindingStartForward?: number | null;
  bindingEndForward?: number | null;
  bindingStartReverse?: number | null;
  bindingEndReverse?: number | null;
  bindingTarget?: string | null;
  bindingTargetLength?: number | null;
  coordinateSystem?: string | null;
  forwardCore?: string | null;
  reverseCore?: string | null;
  workspace?: string | null;
  sequenceRows?: SequenceRow[];
  metrics?: string[];
  /** Original service candidate, retained for follow-up validation calls. */
  raw?: Record<string, unknown>;
}
