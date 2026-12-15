/**
 * The deployment's public base URL for links the app writes into emails and
 * brand identities.
 *
 * One resolver, not per-file chains: the migration made BETTER_AUTH_URL the
 * primary base-URL variable (.env.example documents it as such), and a
 * deployment that set only it — with auth working perfectly — was still
 * sending invoice links pointing at http://localhost:3000 because the email
 * paths read APP_URL/NEXTAUTH_URL only. APP_URL stays first so a deployment
 * that deliberately splits its mail-link host from its auth host keeps that.
 */
export function getAppBaseUrl(): string {
  const raw =
    process.env.APP_URL ||
    process.env.BETTER_AUTH_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}
