// Prevent accidental token disclosure through GUI/native-host diagnostic channels.
// Never log whole request options, cookies or signed URLs.
const URL = /https?:\/\/[^\s"'<>]+/gi;
const PRIVATE = /\b(?:Bearer|Basic)\s+[A-Za-z0-9_\-+.\/=]+/gi;
const KEYVALUE = /\b(?:authorization|cookie|proxy-authorization|x-api-key|x-auth-token|x-session-token|access[_-]?token|refresh[_-]?token|password|client_secret)\b\s*[:=]\s*[^\s,;"'<>]+/gi;
const PATHS = /[A-Z]:\\Users\\[^\\\s]+\\/gi;
export function safeDiagnostic(input, max = 350) {
  if (!Number.isInteger(max) || max < 30 || max > 1000) throw new Error('Invalid diagnostic maximum');
  const raw = input instanceof Error ? input.message : String(input ?? '');
  return raw.replace(URL, '[URL_REDACTED]')
    .replace(PRIVATE, '[AUTH_REDACTED]')
    .replace(KEYVALUE, '[SENSITIVE_REDACTED]')
    .replace(PATHS, 'C:\\Users\\[USER]\\')
    .replace(/[\r\n\t]+/g, ' ').slice(0, max);
}
