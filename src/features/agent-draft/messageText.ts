const clarificationPrefix = 'Clarification for ticket creation from assistant response';
const clarificationSuffix = '\n\nApply my answers (';
export const legacyExtractionPrefix = 'Generate scoped task proposals from our saved discussion';

/** Shows only the user's own answer for wrapped clarification replies (multipart bodies store CRLF). */
export function displayText(role: string, text: string) {
  if (role === 'user' && text.startsWith(legacyExtractionPrefix)) return '_Task proposal request (retired feature)_';
  if (role !== 'user' || !text.startsWith(clarificationPrefix)) return text;
  const normalized = text.replaceAll('\r\n', '\n');
  const marker = '\n\nMy answers:\n';
  const start = normalized.lastIndexOf(marker);
  if (start < 0) return text;
  const answer = normalized.slice(start + marker.length);
  const end = answer.indexOf(clarificationSuffix);
  return end < 0 ? answer : answer.slice(0, end);
}

/** Legacy extraction turns saved raw JSON as the reply; show it as a code block instead of a prose wall. */
export function asReadable(role: string, text: string) {
  const trimmed = text.trim();
  if (role !== 'assistant' || !trimmed.startsWith('{')) return text;
  try { return `\`\`\`json\n${JSON.stringify(JSON.parse(trimmed), null, 2)}\n\`\`\``; } catch { return text; }
}
