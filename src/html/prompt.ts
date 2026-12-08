/** Text for the chat: `Regarding "<selected text>":`, shortened to one readable line. */
export function selectionPrompt(text: string, template: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const short = clean.length > 120 ? `${clean.slice(0, 117)}…` : clean;
  return (template || 'Regarding "{0}":').replace('{0}', short.replace(/"/g, "'"));
}
