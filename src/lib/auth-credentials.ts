import "server-only";

/**
 * The password path, as the application sees it.
 *
 * Everything here lives in `./credential-store`, which carries the
 * documentation and cannot be marked "server-only" because the seed scripts run
 * under tsx where that module does not resolve. This file is the guarded door
 * onto it: application code imports `@/lib/auth-credentials` and gets the
 * client-bundle guard, scripts import the store directly.
 */

export {
  deleteUserCredentials,
  hasPasswordCredential,
  revokeAllUserSessions,
  setUserPassword,
  verifyUserPassword,
} from "./credential-store";

// Re-exported so call sites can keep importing the policy from here.
export {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  WeakPasswordError,
  validatePasswordStrength,
} from "./password-policy";
