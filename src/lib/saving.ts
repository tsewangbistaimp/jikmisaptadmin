// Saving money safely when the connection is bad.
//
// If the answer to a save never arrives, the save may still have worked. The
// app must then not send it again, and must not say that it failed.

/** How long to wait for an answer before treating the save as unconfirmed. */
export const SAVE_TIMEOUT_MS = 30_000;

export const MAYBE_SAVED_MESSAGE = "This may already be saved. Check the payment history first.";

/**
 * True when we cannot know if a save worked: no answer at all, a time-out, or a
 * gateway error. A normal database refusal has a code and was not saved.
 */
export function isUnconfirmed(result: { error: { code?: string } | null; status?: number }) {
  if (!result.error) return false;
  const code = result.error.code ?? "";
  // The database said no, so nothing was saved. The exceptions are the codes
  // for "the server lost its own database connection".
  if (code && code !== "PGRST001" && !code.startsWith("08")) return false;
  const status = result.status ?? 0;
  return status < 300 || status === 408 || status >= 500;
}
