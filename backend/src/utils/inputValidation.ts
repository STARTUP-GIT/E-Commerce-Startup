const CONTROL_OR_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const USERNAME_ASCII_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,30}[a-zA-Z0-9]$/;
const EMAIL_LINEAR_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export function validateUsernameInput(raw: unknown): { valid: boolean; value?: string; message?: string } {
  if (typeof raw !== "string") {
    return { valid: false, message: "Username must be a string" };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 32) {
    return { valid: false, message: "Username must be between 3 and 32 characters" };
  }
  if (CONTROL_OR_BIDI_RE.test(trimmed) || trimmed !== trimmed.normalize("NFC")) {
    return { valid: false, message: "Username contains disallowed or non-normalized characters" };
  }
  if (!USERNAME_ASCII_RE.test(trimmed)) {
    return {
      valid: false,
      message: "Username must contain only ASCII letters, digits, '.', '_', or '-' and start/end with a letter or digit",
    };
  }
  return { valid: true, value: trimmed };
}

export function validateEmailInput(raw: unknown): { valid: boolean; value?: string; message?: string } {
  if (typeof raw !== "string") {
    return { valid: false, message: "Email must be a string" };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || CONTROL_OR_BIDI_RE.test(trimmed)) {
    return { valid: false, message: "Invalid email format" };
  }
  if (!EMAIL_LINEAR_RE.test(trimmed)) {
    return { valid: false, message: "Invalid email format" };
  }
  return { valid: true, value: trimmed };
}

export function validatePasswordInput(
  raw: unknown,
  minLength = 6
): { valid: boolean; value?: string; message?: string } {
  if (typeof raw !== "string") {
    return { valid: false, message: "Password must be a string" };
  }
  if (raw.length < minLength) {
    return { valid: false, message: `Password must be at least ${minLength} characters` };
  }
  if (Buffer.byteLength(raw, "utf8") > 72) {
    return { valid: false, message: "Password must not exceed 72 bytes" };
  }
  return { valid: true, value: raw };
}

export function validatePersonName(
  raw: unknown,
  fieldLabel: string,
  maxLength = 100
): { valid: boolean; value?: string; message?: string } {
  if (typeof raw !== "string") {
    return { valid: false, message: `${fieldLabel} must be a string` };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, message: `${fieldLabel} is required` };
  }
  if (trimmed.length > maxLength || CONTROL_OR_BIDI_RE.test(trimmed)) {
    return { valid: false, message: `${fieldLabel} must be 1 to ${maxLength} valid characters` };
  }
  return { valid: true, value: trimmed };
}
