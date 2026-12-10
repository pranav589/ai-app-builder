export type AuthField = "name" | "email" | "password";
export type FieldErrors = Partial<Record<AuthField, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateName(name: string) {
  const v = name.trim();
  if (!v) return "Enter your name";
  if (v.length > 80) return "Name is too long";
  return undefined;
}

export function validateEmail(email: string) {
  const v = email.trim();
  if (!v) return "Enter your email";
  if (v.length > 254 || !EMAIL_RE.test(v)) return "Enter a valid email address";
  return undefined;
}

// Throwaway-inbox domains: each would be a fresh set of free credits. A short list of the common ones, not a
// complete one: add domains here when abuse shows up. It is checked on the email form and again, for every sign-in
// method, where an account is created (`ensureUser`).
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamailblock.com", "sharklasers.com", "grr.la",
  "10minutemail.com", "10minutemail.net", "tempmail.com", "temp-mail.org", "temp-mail.io", "tempmail.net", "tempail.com", "tempinbox.com",
  "yopmail.com", "yopmail.net", "trashmail.com", "trashmail.net", "getnada.com", "nada.email", "throwawaymail.com", "maildrop.cc",
  "dispostable.com", "fakeinbox.com", "mailnesia.com", "mintemail.com", "emailondeck.com", "moakt.com", "burnermail.io",
  "discard.email", "mohmal.com", "mytemp.email", "tmpmail.org", "tmpmail.net", "mailcatch.com", "spamgourmet.com", "33mail.com",
]);

export function isDisposableEmail(email: string) {
  const parts = (email.trim().toLowerCase().split("@").pop() ?? "").split(".");
  // A subdomain of a throwaway provider counts too (x.mailinator.com).
  return parts.some((_, i) => DISPOSABLE_DOMAINS.has(parts.slice(i).join(".")));
}

export function validatePassword(password: string, mode: "sign-in" | "sign-up") {
  if (!password) return "Enter your password";
  if (mode === "sign-up") {
    if (password.length < 8) return "Use at least 8 characters";
    if (password.length > 128) return "Use at most 128 characters";
  }
  return undefined;
}

export function validateCredentials(
  mode: "sign-in" | "sign-up",
  input: { name?: string; email: string; password: string }
): FieldErrors {
  const errors: FieldErrors = {
    email: validateEmail(input.email),
    password: validatePassword(input.password, mode),
  };
  if (mode === "sign-up") {
    errors.name = validateName(input.name ?? "");
    // Only at sign-up: someone who already has an account with such an address can still sign in.
    if (!errors.email && isDisposableEmail(input.email)) errors.email = "Use a permanent email address, not a disposable one";
  }
  for (const key of Object.keys(errors) as AuthField[]) {
    if (!errors[key]) delete errors[key];
  }
  return errors;
}
