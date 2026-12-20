export const pageBytes = 32000;

// Only fixed, actionable messages cross the CLI and Swift error boundaries.
export class ReviewScopeError extends Error {
  name = 'ReviewScopeError';
}

export function rejectScope(message) {
  throw new ReviewScopeError(message);
}
