/**
 * Something the provider said no to, in words an editor can act on.
 *
 * The provider's own message goes to the server log instead: it can quote the
 * request, and the request is the content.
 */
export class ProviderError extends Error {}

export const explainStatus = (status: number | undefined): string => {
  if (status === 401 || status === 403) return 'The provider rejected the API key.';
  if (status === 404) return 'The provider does not know that address or model.';
  if (status === 413) return 'The text is too long for the provider.';
  if (status === 429 || status === 529) return 'The provider is busy. Try again in a moment.';
  if (status === 456) return 'The DeepL character quota for this period is used up.';
  return status
    ? `The provider answered with an error (${status}).`
    : 'Could not reach the provider.';
};
