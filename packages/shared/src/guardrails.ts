// Guardrails: block destructive commands and mask secrets in log streams.

export interface GuardrailResult {
  blocked: boolean;
  reason?: string;
}

// Regex patterns for commands that must NOT run without explicit user approval.
// Case-insensitive. If any matches the input to a terminal, the input is refused
// and the task is flagged `blocked`.
export const BLOCKED_COMMAND_PATTERNS: RegExp[] = [
  /git\s+reset\s+--hard/i,
  /git\s+push(\s+--force|\s+-f\b|\s+-f$)/i,
  /git\s+commit\b/i,
  /git\s+merge\b/i,
  /git\s+rebase\b/i,
  /git\s+branch\s+-D\b/i,
  /rm\s+-rf?\b/i,
  /drop\s+(table|database)\b/i,
  /truncate\s+table\b/i,
  /chmod\s+-R\b/i,
  /chown\s+-R\b/i,
  /:\s*\(\s*\)\s*\{\s*:\s*.*;\s*\}\s*;/i, // fork-bomb-ish: :(){ :; };
  /\bmkfs\b/i,
  /\bdd\s+if=\/dev\//i,
];

export function checkCommand(input: string): GuardrailResult {
  for (const re of BLOCKED_COMMAND_PATTERNS) {
    if (re.test(input)) {
      return {
        blocked: true,
        reason: `Command matches blocked pattern: ${re.source}`,
      };
    }
  }
  return { blocked: false };
}

// Secret-masking patterns. Anything resembling a secret in streamed output is
// replaced with *** before being written to logs or sent to the UI.
const SECRET_PATTERNS: { re: RegExp; repl: string | ((s: string) => string) }[] = [
  // ENV-style assignments: API_KEY=..., TOKEN=..., SECRET=...
  { re: /((?:API[_-]?KEY|ACCESS[_-]?TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET|DB[_-]?PASSWORD)\s*[:=]\s*)([^\s"']+)/gi, repl: '$1***' },
  // AWS access key id
  { re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, repl: '***' },
  // GitHub tokens
  { re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, repl: '***' },
  // Generic long hex/base64-ish token after "Bearer "
  { re: /(Bearer\s+)([A-Za-z0-9._\-]{20,})/gi, repl: '$1***' },
  // .env file line echoes
  { re: /^([A-Z0-9_]{3,}=.+)$/gm, repl: m => (/^[A-Z0-9_]{6,}=/.test(m) ? '***' : m) },
];

export function maskSecrets(text: string): string {
  let out = text;
  for (const { re, repl } of SECRET_PATTERNS) {
    out = typeof repl === 'string' ? out.replace(re, repl) : out.replace(re, repl);
  }
  return out;
}