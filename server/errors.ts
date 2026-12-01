/** Readable text for a caught value, which may not be an Error. */
export const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
