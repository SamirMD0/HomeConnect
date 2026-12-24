/**
 * True when the server refused the record: deleted, or in a branch this user may
 * not see. Any other failed refresh is a connection problem, and what is already
 * on screen stays there with whatever is being typed over it.
 */
export function isRecordGone(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null | undefined)?.response?.status;
  return status === 403 || status === 404;
}
