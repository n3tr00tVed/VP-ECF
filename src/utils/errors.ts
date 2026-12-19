/** Error helpers. Messages surfaced to users must never leak student PII. */

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'An unexpected error occurred.';
  }
}

export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string = 'app_error'
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AppError(message);
}
