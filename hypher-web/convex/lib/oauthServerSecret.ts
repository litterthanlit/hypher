/**
 * Whether a caller presented this deployment's OAuth server secret. Only
 * Hypher's Next.js server holds it. Public functions that accept a token hash
 * check it first: a stored hash is then not a credential, and the clock the
 * caller sends is the server's own.
 */
export function hasOAuthServerSecret(serverSecret: unknown): boolean {
  const expected = process.env.HYPHER_OAUTH_CONSENT_SECRET;
  return Boolean(expected) && typeof serverSecret === "string" && serverSecret === expected;
}
