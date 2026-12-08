/**
 * The Cowork request every editor sends to the extension host (Markdown text and diagrams,
 * HTML decks, ...): a line range of the file plus an optional natural-language prompt.
 * Pure: shared by the webviews and the host.
 */

export interface CoworkRequest {
  /** 1-based first line of the file the request is about (omit for the whole file). */
  startLine?: number;
  /** 1-based last line (inclusive). */
  endLine?: number;
  /** Text appended after the `#file:` reference in the chat input, e.g. `Regarding "Revenue":`. */
  prompt?: string;
}

/** The webview -> host message for a Cowork request. */
export interface CoworkMessage extends CoworkRequest {
  type: 'cowork';
}

export const MAX_COWORK_PROMPT_LENGTH = 2000;

/** Builds the message posted by a webview; empty fields are left out. */
export function coworkMessage(req: CoworkRequest = {}): CoworkMessage {
  const msg: CoworkMessage = { type: 'cowork' };
  if (typeof req.startLine === 'number' && req.startLine > 0) {
    msg.startLine = req.startLine;
    msg.endLine = typeof req.endLine === 'number' && req.endLine >= req.startLine ? req.endLine : req.startLine;
  }
  if (req.prompt) msg.prompt = req.prompt;
  return msg;
}

/**
 * Validates an untrusted message from a webview. A request with lines continues the current
 * chat; a request for the whole file starts a new conversation.
 */
export function parseCoworkMessage(message: Record<string, unknown>): CoworkRequest & { newConversation: boolean } {
  const start = message.startLine;
  const hasLines = typeof start === 'number' && Number.isFinite(start) && start > 0;
  const end = message.endLine;
  return {
    newConversation: !hasLines,
    startLine: hasLines ? (start as number) : undefined,
    endLine: hasLines && typeof end === 'number' && Number.isFinite(end) ? (end as number) : undefined,
    prompt: typeof message.prompt === 'string' && message.prompt ? message.prompt.slice(0, MAX_COWORK_PROMPT_LENGTH) : undefined,
  };
}

/** Text for the chat: `Regarding "<selected text>":`, shortened to one readable line. */
export function selectionPrompt(text: string, template: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const short = clean.length > 120 ? `${clean.slice(0, 117)}…` : clean;
  return (template || 'Regarding "{0}":').replace('{0}', short.replace(/"/g, "'"));
}
