/** Readable text for a caught value, which may not be an Error. */
export const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
/** Whether a caught value carries this HTTP status, as API request errors do. */
export const hasStatus = (cause: unknown, status: number) => typeof cause === 'object' && cause !== null && 'status' in cause && cause.status === status;
