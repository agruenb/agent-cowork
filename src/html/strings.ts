import { t } from '../i18n';

/**
 * Localized labels of the HTML editor webview. The webview gets them as one dictionary
 * (init and language changes), so the deck iframe never has to be reloaded for a language switch.
 */
export function htmlEditorStrings(): Record<string, string> {
  return {
    toolbar: t('HTML Werkzeugleiste'),
    modeEdit: t('Bearbeiten: Text anklicken und tippen'),
    modeInteract: t('Bedienen: Klicks und Tasten gehen an die Seite'),
    modeEditLabel: t('Bearbeiten'),
    modeInteractLabel: t('Bedienen'),
    bold: t('Fett (Cmd+B)'),
    italic: t('Kursiv (Cmd+I)'),
    strike: t('Durchgestrichen (Cmd+Shift+X)'),
    formatDisabled: t('Hier nicht möglich: Formatierung ist gemischt oder kommt von außerhalb des Textes'),
    formatNoText: t('Zuerst einen Text zum Bearbeiten anklicken'),
    replaceImage: t('Bild ersetzen (oder Bilddatei mit gedrückter Umschalttaste auf ein Bild ziehen)'),
    replaceImageNone: t('Zuerst ein Bild anklicken'),
    aiEdits: t('KI-Änderungen'),
    after: t('Nachher'),
    before: t('Vorher'),
    sideBySide: t('Nebeneinander'),
    showCodeChanges: t('Code-Änderungen anzeigen'),
    reject: t('Verwerfen'),
    rejectTitle: t('KI-Änderungen verwerfen'),
    accept: t('Übernehmen'),
    acceptTitle: t('KI-Änderungen übernehmen'),
    present: t('Präsentieren'),
    exitPresent: t('Präsentation beenden (Esc)'),
    openInBrowser: t('Im Browser öffnen'),
    coworkTitle: t('Mit KI-Agent an dieser Datei zusammenarbeiten (Auswahl wird mitgeschickt)'),
    coworkSelectionTitle: t('Mit KI-Agent an der Auswahl zusammenarbeiten'),
    reload: t('Neu laden'),
    dropHint: t('Umschalttaste gedrückt halten, um das Bild abzulegen'),
    bannerExternal: t('Die Datei wurde geändert. Neu laden, um die Änderungen zu sehen.'),
    bannerConflict: t('Die Datei wurde gleichzeitig an dieser Stelle geändert. Deine letzte Eingabe wurde nicht gespeichert.'),
    reviewEditHint: t('Bearbeiten pausiert, bis du entscheidest'),
    promptSelection: t('Zu "{0}":'),
  };
}
