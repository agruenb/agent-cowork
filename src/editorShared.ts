/**
 * Host-side helpers shared by the Markdown and the HTML editor providers.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { t } from './i18n';
import { parseCoworkMessage } from './cowork/request';

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'];

export function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

/** Replaces the whole text of a document in one edit (one undo step). */
export async function replaceDocumentText(document: vscode.TextDocument, text: string): Promise<boolean> {
  const edit = new vscode.WorkspaceEdit();
  const fullRange = new vscode.Range(
    0,
    0,
    document.lineCount,
    document.lineCount > 0 ? document.lineAt(document.lineCount - 1).range.end.character : 0
  );
  edit.replace(document.uri, fullRange, text);
  return vscode.workspace.applyEdit(edit);
}

/**
 * Tells the active chat editing session (Copilot Chat, other agents) that the user accepted
 * or rejected the agent's changes to this file. Returns the command that ran, if any.
 */
export async function resolveChatEdits(uri: vscode.Uri, decision: 'accept' | 'discard'): Promise<string | undefined> {
  const availableCommands = new Set(await vscode.commands.getCommands(true));
  const candidateCommands =
    decision === 'accept'
      ? ['chatEditing.acceptFile', 'interactiveEditor.accept', 'antigravity.agent.accept', 'antigravity.chat.accept', 'chatEditing.acceptAllFiles']
      : ['chatEditing.discardFile', 'interactiveEditor.discard', 'antigravity.agent.discard', 'antigravity.chat.discard', 'chatEditing.discardAllFiles'];
  const pattern = decision === 'accept' ? /chatEditing\.accept/i : /chatEditing\.discard/i;
  for (const cmd of availableCommands) {
    if (pattern.test(cmd) && !candidateCommands.includes(cmd)) {
      candidateCommands.push(cmd);
    }
  }
  for (const cmd of candidateCommands) {
    if (availableCommands.has(cmd)) {
      try {
        await vscode.commands.executeCommand(cmd, uri);
        console.log(`Agent Cowork: Executed chat ${decision} command '${cmd}'`);
        return cmd;
      } catch (err) {
        console.warn(`Agent Cowork: Error executing '${cmd}':`, err);
      }
    }
  }
  return undefined;
}

/** Path of `target` relative to the folder of `document`, with forward slashes. */
function relativeToDocument(document: vscode.TextDocument, target: string): string {
  return path.relative(path.dirname(document.uri.fsPath), target).split(path.sep).join('/');
}

function isInsideDocumentFolder(document: vscode.TextDocument, target: string): boolean {
  const rel = path.relative(path.dirname(document.uri.fsPath), target);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function isImagePath(p: string): boolean {
  return IMAGE_EXTENSIONS.includes(path.extname(p).slice(1).toLowerCase());
}

/**
 * Makes an image usable from a document and returns its path relative to the document.
 * Images inside the document's folder are referenced where they are; images elsewhere are
 * copied into an `assets/` folder next to the document first (never overwriting a file),
 * so every stored path is a plain downward path that keeps working when the folder moves.
 */
export async function importImageForDocument(
  document: vscode.TextDocument,
  image: vscode.Uri
): Promise<{ relativePath: string; copied: boolean } | undefined> {
  if (document.uri.scheme !== 'file' || image.scheme !== 'file') {
    return undefined;
  }
  if (isInsideDocumentFolder(document, image.fsPath)) {
    return { relativePath: relativeToDocument(document, image.fsPath), copied: false };
  }
  const assetsDir = vscode.Uri.file(path.join(path.dirname(document.uri.fsPath), 'assets'));
  await vscode.workspace.fs.createDirectory(assetsDir);
  const ext = path.extname(image.fsPath);
  const base = path.basename(image.fsPath, ext);
  let target = vscode.Uri.joinPath(assetsDir, `${base}${ext}`);
  for (let i = 2; i < 1000; i++) {
    try {
      await vscode.workspace.fs.stat(target);
    } catch {
      break;
    }
    target = vscode.Uri.joinPath(assetsDir, `${base}-${i}${ext}`);
  }
  await vscode.workspace.fs.copy(image, target, { overwrite: false });
  return { relativePath: relativeToDocument(document, target.fsPath), copied: true };
}

/** Lets the user choose an image file for a document (see importImageForDocument). */
export async function pickImageFile(
  document: vscode.TextDocument
): Promise<{ relativePath: string; name: string } | undefined> {
  if (document.uri.scheme !== 'file') {
    return undefined;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    canSelectFiles: true,
    canSelectFolders: false,
    defaultUri: vscode.Uri.joinPath(document.uri, '..'),
    title: t('Bild auswählen'),
    openLabel: t('Bild auswählen'),
    filters: { [t('Bilder')]: IMAGE_EXTENSIONS },
  });
  const target = picked?.[0];
  if (!target) {
    return undefined;
  }
  const imported = await importImageForDocument(document, target);
  if (!imported) {
    return undefined;
  }
  return { relativePath: imported.relativePath, name: path.basename(target.fsPath, path.extname(target.fsPath)) };
}

/**
 * Handles a `cowork` message from any editor webview (see `src/cowork/request.ts`): saves the
 * document so the agent reads what is on screen, then opens the chat with the file reference,
 * the line range and the prompt. Lines continue the current chat; the whole file starts a new one.
 */
export async function handleCoworkMessage(document: vscode.TextDocument, message: Record<string, unknown>): Promise<void> {
  if (document.isDirty) {
    await document.save();
  }
  await vscode.commands.executeCommand('agent-cowork.coworkWithFile', document.uri, parseCoworkMessage(message));
}
