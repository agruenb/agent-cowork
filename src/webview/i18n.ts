export type WebviewLanguage = 'en' | 'de';

let currentLanguage: WebviewLanguage = 'de';

/**
 * Returns the active language in the webview context.
 * Reads document.documentElement.lang; defaults to 'de' if unspecified or in tests.
 */
export function getWebviewLanguage(): WebviewLanguage {
  if (typeof document !== 'undefined' && document.documentElement) {
    const docLang =
      document.documentElement.lang || document.documentElement.getAttribute('lang');
    if (docLang) {
      const lower = docLang.toLowerCase();
      if (lower.startsWith('en')) {
        return 'en';
      }
      if (lower.startsWith('de')) {
        return 'de';
      }
    }
  }
  return currentLanguage;
}

/**
 * Explicitly sets the webview language and updates document.documentElement.lang.
 */
export function setWebviewLanguage(lang: WebviewLanguage): void {
  currentLanguage = lang;
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = lang;
  }
}

const enWebviewTranslations: Record<string, string> = {
  // Toolbar and general labels
  'Editor Werkzeugleiste': 'Editor Toolbar',
  'Textformatierung': 'Text formatting',
  'Normaler Text': 'Normal text',
  'Überschrift 1 (Groß)': 'Heading 1 (Large)',
  'Überschrift 2 (Mittel)': 'Heading 2 (Medium)',
  'Überschrift 3 (Klein)': 'Heading 3 (Small)',
  'Überschrift 4 (Sehr klein)': 'Heading 4 (Very small)',
  'Fett (Cmd+B)': 'Bold (Cmd+B)',
  'Kursiv (Cmd+I)': 'Italic (Cmd+I)',
  'Durchgestrichen': 'Strikethrough',
  'Aufgabenliste (Checkliste)': 'Task list (Checklist)',
  'Aufzählungsliste': 'Bulleted list',
  'Nummerierte Liste': 'Numbered list',
  'Zitat / Info-Kasten': 'Quote / Callout',
  'Tabelle einfügen': 'Insert table',
  'Bild einfügen': 'Insert image',
  'Code-Block': 'Code block',
  'Markdown-Quelltext anzeigen oder bearbeiten': 'View or edit Markdown source',
  'Mit KI-Agent an diesem Dokument zusammenarbeiten': 'Cowork with AI Agent on this document',
  'Mit KI-Agent an den ausgewählten Zeilen zusammenarbeiten': 'Cowork with AI Agent on selected lines',
  'Symbolleiste einklappen': 'Collapse toolbar',
  'Symbolleiste ausklappen': 'Expand toolbar',
  'KI-Änderungen': 'AI Edits',
  'KI-Änderungen übernehmen': 'Accept AI changes',
  'KI-Änderungen verwerfen': 'Reject AI changes',
  'Übernehmen': 'Accept',
  'Verwerfen': 'Reject',
  'Weitere Werkzeuge': 'More tools',
  'Ansicht': 'View',
  'Formatierte Ansicht': 'Formatted view',
  'Cowork hat 1 Stelle geändert': 'Cowork changed 1 place',
  'Cowork hat {0} Stellen geändert': 'Cowork changed {0} places',
  'Vorherige Änderung (Umschalt+F7)': 'Previous change (Shift+F7)',
  'Nächste Änderung (F7)': 'Next change (F7)',
  'Bearbeiten pausiert, bis du entscheidest': 'Editing paused until you decide',
  'Schließen': 'Close',
  'Arbeitsordner anzeigen': 'Show workspace folder',
  'Markdown eingeben...': 'Enter Markdown...',

  // Find and Replace
  'Suchen (Cmd+F)': 'Find (Cmd+F)',
  'Suchen (Ctrl+F)': 'Find (Ctrl+F)',
  'Suchen': 'Find',
  'Ersetzen': 'Replace',
  'Ersetzen ein-/ausblenden': 'Toggle Replace',
  'Alles ersetzen': 'Replace All',
  'Vorheriges Ergebnis (Umschalt+Eingabe)': 'Previous match (Shift+Enter)',
  'Vorheriges Ergebnis': 'Previous match',
  'Nächstes Ergebnis (Eingabe)': 'Next match (Enter)',
  'Nächstes Ergebnis': 'Next match',
  'Groß-/Kleinschreibung beachten': 'Match Case',
  'Nur ganzes Wort': 'Match Whole Word',
  'Keine Ergebnisse': 'No results',
  '{0} von {1}': '{0} of {1}',
  'Schließen (Esc)': 'Close (Esc)',
  'Suchen und Ersetzen': 'Find and Replace',

  // Code block
  'Code': 'Code',
  'Code-Typ bearbeiten': 'Edit code language',
  '// Code hier eingeben...': '// Enter code here...',
  'Code kopieren': 'Copy code',
  'Kopiert!': 'Copied!',
  'Code anzeigen': 'Show code',
  'Diagramm anzeigen': 'Show diagram',
  'Mermaid Syntaxfehler': 'Mermaid syntax error',
  'Vergrößern': 'Zoom in',
  'Verkleinern': 'Zoom out',
  'Zoom zurücksetzen': 'Reset zoom',

  // Quote
  'Zitat...': 'Quote...',

  // Block delete
  'Block löschen': 'Delete block',
  'Tabelle löschen?': 'Delete table?',
  'Möchten Sie diese Tabelle wirklich löschen?': 'Are you sure you want to delete this table?',
  'Code-Block löschen?': 'Delete code block?',
  'Möchten Sie diesen Code-Block wirklich löschen?': 'Are you sure you want to delete this code block?',
  'Zitat löschen?': 'Delete quote?',
  'Möchten Sie dieses Zitat wirklich löschen?': 'Are you sure you want to delete this quote?',
  'Trennlinie löschen?': 'Delete divider?',
  'Möchten Sie diese Trennlinie wirklich löschen?': 'Are you sure you want to delete this divider?',
  'Bild löschen?': 'Delete image?',
  'Möchten Sie dieses Bild wirklich löschen?': 'Are you sure you want to delete this image?',
  'Block löschen?': 'Delete block?',
  'Möchten Sie diesen Block wirklich löschen?': 'Are you sure you want to delete this block?',
  'Abbrechen': 'Cancel',
  'Löschen': 'Delete',

  // Table controls
  'Spalte ziehen zum Verschieben': 'Drag column to reorder',
  'Spalte löschen': 'Delete column',
  'Spalte löschen?': 'Delete column?',
  'Inhalte in dieser Spalte gehen verloren.': 'Contents in this column will be lost.',
  'Spalte hinzufügen': 'Add column',
  'Spalte hier einfügen': 'Insert column here',
  'Spalte {0}': 'Column {0}',
  'Zeile ziehen zum Verschieben': 'Drag row to reorder',
  'Zeile löschen': 'Delete row',
  'Zeile löschen?': 'Delete row?',
  'Inhalte in dieser Zeile gehen verloren.': 'Contents in this row will be lost.',
  'Zeile hinzufügen': 'Add row',
  'Zeile hier einfügen': 'Insert row here',

  // Task list controls
  'Eintrag ziehen zum Verschieben': 'Drag item to reorder',
  'Eintrag löschen': 'Delete item',
  'Erledigten Eintrag nach oben verschieben': 'Move completed item to top',

  // Table default templates
  'Spalte 1': 'Column 1',
  'Spalte 2': 'Column 2',
  'Spalte 3': 'Column 3',
  'Inhalt 1': 'Content 1',
  'Inhalt 2': 'Content 2',
  'Inhalt 3': 'Content 3',
  'Inhalt 4': 'Content 4',
  'Inhalt 5': 'Content 5',
  'Inhalt 6': 'Content 6',
  // Diagram collaboration (select, ask agent, edit, review)
  'Diagramm-Auswahl': 'Diagram selection',
  'Element anklicken zum Auswählen · Umschalt+Klick/-Ziehen für mehrere · Doppelklick zum Umbenennen': 'Click an element to select it · Shift+click/drag for several · Double-click to rename',
  'Element anklicken zum Auswählen · Umschalt+Klick/-Ziehen für mehrere': 'Click an element to select it · Shift+click/drag for several',
  'Nachher': 'After',
  'Vorher': 'Before',
  'Nebeneinander': 'Side by side',
  'Code-Änderungen': 'Code diff',
  'Mit KI-Agent an diesem Diagramm zusammenarbeiten': 'Cowork with AI Agent on this diagram',
  'Diagramm maximieren': 'Maximize diagram',
  'Maximierte Ansicht verlassen (Esc)': 'Exit maximized view (Esc)',
  '{0} hinzugefügt · {1} umbenannt · {2} entfernt': '{0} added · {1} renamed · {2} removed',
  '1 Element ausgewählt': '1 element selected',
  '{0} Elemente ausgewählt': '{0} elements selected',
  'Auswahl an den KI-Agenten übergeben': 'Cowork with AI Agent on the selection',
  'Umbenennen': 'Rename',
  'Umbenennen (F2 oder Doppelklick)': 'Rename (F2 or double-click)',
  'Hinzufügen': 'Add',
  'Verbinden': 'Connect',
  'Pfeil zwischen den beiden Elementen einfügen': 'Add an arrow between the two elements',
  'Form': 'Shape',
  'Form ändern': 'Change shape',
  'Farbe': 'Color',
  'Farbe ändern': 'Change color',
  'Notiz': 'Note',
  'Notiz als Mermaid-Kommentar (%%) über dem Element einfügen': 'Insert a note as a Mermaid comment (%%) above the element',
  'Auswahl löschen (Entf)': 'Delete selection (Del)',
  'Auswahl aufheben (Esc)': 'Clear selection (Esc)',
  'Unterpunkt hinzufügen': 'Add sub-item',
  'Karte hinzufügen': 'Add card',
  'Schritt in dieser Gruppe hinzufügen': 'Add a step to this group',
  'Verbundenen Schritt hinzufügen': 'Add connected step',
  'Klicken: verbundenen Schritt hinzufügen · Ziehen: mit anderem Schritt verbinden': 'Click: add connected step · Drag: connect to another step',
  'Beschriftung des Pfeils': 'Arrow label',
  'Neuer Name': 'New name',
  'Notiz (wird als %%-Kommentar gespeichert)': 'Note (saved as a %% comment)',
  'Neue Idee': 'New idea',
  'Neue Aufgabe': 'New task',
  'Neuer Schritt': 'New step',
  'Rechteck': 'Rectangle',
  'Abgerundet': 'Rounded',
  'Pille': 'Pill',
  'Entscheidung': 'Decision',
  'Kreis': 'Circle',
  'Sechseck': 'Hexagon',
  'Datenbank': 'Database',
  'Ein-/Ausgabe': 'Input / output',
  'Blau': 'Blue',
  'Grün': 'Green',
  'Gelb': 'Yellow',
  'Orange': 'Orange',
  'Rot': 'Red',
  'Lila': 'Purple',
  'Grau': 'Gray',
  'Standard': 'Default',
};

/**
 * Translates a key for the webview.
 */
export function translateWebview(
  lang: WebviewLanguage,
  key: string,
  ...args: (string | number)[]
): string {
  let template = key;
  if (lang === 'en') {
    template = enWebviewTranslations[key] || key;
  }

  if (args.length > 0) {
    return template.replace(/\{(\d+)\}/g, (match, index) => {
      const idx = parseInt(index, 10);
      return idx >= 0 && idx < args.length ? String(args[idx]) : match;
    });
  }

  return template;
}

/**
 * Translates a key based on the current webview language.
 */
export function tWebview(key: string, ...args: (string | number)[]): string {
  const lang = getWebviewLanguage();
  return translateWebview(lang, key, ...args);
}
