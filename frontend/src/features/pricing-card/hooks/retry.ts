/** A refusal (4xx) is shown at once; only a lost or broken answer is tried again. */
export const retryUnlessRefused = (count: number, error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return !(status !== undefined && status < 500) && count < 2;
};
