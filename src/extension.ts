import * as vscode from 'vscode';
import * as path from 'path';
import { WelcomePanel } from './welcomePanel';
import { FolderTreeProvider, FolderItem } from './folderTreeProvider';
import { MarkdownEditorProvider } from './markdownEditorProvider';
import { HtmlEditorProvider } from './htmlEditorProvider';
import { coworkWithFile, coworkWithFolder, CoworkChatOptions } from './coworkChat';
import {
  renameItem,
  duplicateItem,
  copyItem,
  cutItem,
  pasteItem,
  deleteItem,
} from './fileOperations';
import { ensureDefaultExtension, getDefaultDatePrefix } from './utils/fileOperations';
import { t } from './i18n';
import {
  createCoworkStatusBarItem,
  updateCoworkStatusBarItem,
  createDarkModeStatusBarItem,
  updateDarkModeStatusBarItem,
  isCoworkViewEnabled,
  isDarkModeEnabled,
  toggleCoworkView,
  toggleDarkMode,
  openCoworkTreeView,
  applyCoworkView,
  applyCoworkTheme,
  setCoworkManagerContext,
  extractUriFromTab,
  THEME_NAME,
  DARK_THEME_NAME,
} from './coworkViewManager';
import {
  getFilePastelColors,
  getFilenameHue,
  getDarkShade,
  getLightShade,
  getDefaultTabColors,
} from './utils/colorUtils';

/**
 * Enforces the light theme with green accents and custom file icon theme.
 */
async function enforceTheme(): Promise<void> {
  await applyCoworkTheme(true);
}

/**
 * Disables VS Code's built-in welcome page and closes any existing default welcome/walkthrough tabs.
 */
async function closeDefaultWelcomeTabs(): Promise<void> {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      // Check for VS Code built-in welcome walkthrough / getting started tabs
      const isWalkthrough = tab.input instanceof vscode.TabInputWebview && tab.input.viewType === 'gettingStarted';
      const isDefaultWelcomeLabel =
        tab.label.toLowerCase() === 'welcome' ||
        tab.label.toLowerCase() === 'get started' ||
        tab.label.toLowerCase() === 'erste schritte' ||
        tab.label.toLowerCase() === 'willkommen';

      if (isWalkthrough || (isDefaultWelcomeLabel && !(tab.input instanceof vscode.TabInputWebview && tab.input.viewType === WelcomePanel.viewType))) {
        await vscode.window.tabGroups.close(tab);
      }
    }
  }
}

async function suppressDefaultWelcome(context: vscode.ExtensionContext): Promise<void> {
  const workbenchConfig = vscode.workspace.getConfiguration('workbench');
  const startupEditor = workbenchConfig.get<string>('startupEditor');

  if (startupEditor !== 'none') {
    await workbenchConfig.update('startupEditor', 'none', vscode.ConfigurationTarget.Global);
  }

  // Close immediately
  await closeDefaultWelcomeTabs();

  // Also listen for any tabs opening shortly during startup and close them if they are default welcome
  const tabListener = vscode.window.tabGroups.onDidChangeTabs(async () => {
    await closeDefaultWelcomeTabs();
  });
  context.subscriptions.push(tabListener);

  // Unsubscribe the active tab listener after 3 seconds to avoid unnecessary overhead
  setTimeout(() => {
    tabListener.dispose();
  }, 3000);
}


/**
 * Simplifies the workbench layout for non-technical users:
 * - Hides the left-hand activity bar button strip (Git, Extensions, Run, etc.)
 * - Opens our custom Agent Cowork folder view in the sidebar
 */
async function enforceSimpleLayout(): Promise<void> {
  const workbenchConfig = vscode.workspace.getConfiguration('workbench');

  // In modern VS Code (>=1.83), 'workbench.activityBar.location' controls whether the activity bar is hidden.
  // We check workbenchConfig.inspect to ensure the setting exists before attempting to write it.
  const locationInspection = workbenchConfig.inspect('activityBar.location');
  if (locationInspection !== undefined) {
    const currentLocation = workbenchConfig.get<string>('activityBar.location');
    if (currentLocation !== 'hidden') {
      try {
        await workbenchConfig.update('activityBar.location', 'hidden', vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.activityBar.location:', err);
      }
    }
  }

  // Hide breadcrumbs bar above documents
  const breadcrumbsConfig = vscode.workspace.getConfiguration('breadcrumbs');
  if (breadcrumbsConfig.get<boolean>('enabled') !== false) {
    try {
      await breadcrumbsConfig.update('enabled', false, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update breadcrumbs.enabled:', err);
    }
  }

  // Hide the view selector / editor actions toolbar in the editor tab/title bar
  const editorActionInspection = workbenchConfig.inspect('editor.editorActionsLocation');
  if (editorActionInspection !== undefined) {
    const currentActionLocation = workbenchConfig.get<string>('editor.editorActionsLocation');
    if (currentActionLocation !== 'hidden') {
      try {
        await workbenchConfig.update('editor.editorActionsLocation', 'hidden', vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.editor.editorActionsLocation:', err);
      }
    }
  }

  // Hide the search bar (Command Center) in the top title bar
  const windowConfig = vscode.workspace.getConfiguration('window');
  if (windowConfig.get<boolean>('commandCenter') !== false) {
    try {
      await windowConfig.update('commandCenter', false, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update window.commandCenter:', err);
    }
  }

  // Hide layout controls (customize layout buttons) in the top bar
  const layoutControlInspection = workbenchConfig.inspect('layoutControl.enabled');
  if (layoutControlInspection !== undefined) {
    if (workbenchConfig.get<boolean>('layoutControl.enabled') !== false) {
      try {
        await workbenchConfig.update('layoutControl.enabled', false, vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.layoutControl.enabled:', err);
      }
    }
  }

  // Hide navigation controls (back/forward arrows) in the top title bar if present
  const navigationControlInspection = workbenchConfig.inspect('navigationControl.enabled');
  if (navigationControlInspection !== undefined) {
    if (workbenchConfig.get<boolean>('navigationControl.enabled') !== false) {
      try {
        await workbenchConfig.update('navigationControl.enabled', false, vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.navigationControl.enabled:', err);
      }
    }
  }



  // Enforce browser-like tab bar behavior
  await enforceBrowserTabBar();

  // Enforce comfortable font size and tree spacing for older users / beginners
  await enforceAccessibilitySettings();

  // Focus our custom Agent Cowork folder view
  try {
    await vscode.commands.executeCommand('agentCowork.folderView.focus');
  } catch (err) {
    console.warn('Unable to focus Agent Cowork folder view:', err);
  }
}

/**
 * Configures the editor tabs to behave like a modern web browser:
 * - Tabs shrink to fit the window width instead of immediately horizontally scrolling
 * - Only scroll horizontally when tabs reach minimum width
 * - Disables preview mode so clicked files open permanently without replacing the active tab
 * - Keeps tabs on a single clean row (no wrap)
 * - Ensures close button and tab icons are always visible
 * - Highlights modified tabs clearly
 */
export async function enforceBrowserTabBar(): Promise<void> {
  const workbenchConfig = vscode.workspace.getConfiguration('workbench');

  // Ensure tab height density is default (tallest standard tab height)
  const windowConfig = vscode.workspace.getConfiguration('window');
  if (windowConfig.get<string>('density.editorTabHeight') !== 'default') {
    try {
      await windowConfig.update('density.editorTabHeight', 'default', vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update window.density.editorTabHeight:', err);
    }
  }

  // Set tab sizing to 'shrink' so tabs shrink to fit the window width instead of horizontally scrolling
  const tabSizingInspection = workbenchConfig.inspect('editor.tabSizing');
  if (tabSizingInspection !== undefined) {
    if (workbenchConfig.get<string>('editor.tabSizing') !== 'shrink') {
      try {
        await workbenchConfig.update('editor.tabSizing', 'shrink', vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.editor.tabSizing:', err);
      }
    }
  }

  // Ensure tabs stay on a single horizontal row (no multi-line wrapping)
  if (workbenchConfig.get<boolean>('editor.wrapTabs') !== false) {
    try {
      await workbenchConfig.update('editor.wrapTabs', false, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.wrapTabs:', err);
    }
  }

  // Ensure tabs are shown as multiple tabs
  if (workbenchConfig.get<string>('editor.showTabs') !== 'multiple') {
    try {
      await workbenchConfig.update('editor.showTabs', 'multiple', vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.showTabs:', err);
    }
  }

  // Disable preview mode so clicking files opens permanent tabs like browser tabs
  if (workbenchConfig.get<boolean>('editor.enablePreview') !== false) {
    try {
      await workbenchConfig.update('editor.enablePreview', false, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.enablePreview:', err);
    }
  }
  if (workbenchConfig.get<boolean>('editor.enablePreviewFromQuickOpen') !== false) {
    try {
      await workbenchConfig.update('editor.enablePreviewFromQuickOpen', false, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.enablePreviewFromQuickOpen:', err);
    }
  }

  // Ensure tab close button is visible
  const closeVisibilityInspection = workbenchConfig.inspect('editor.tabActionCloseVisibility');
  if (closeVisibilityInspection !== undefined) {
    if (workbenchConfig.get<boolean>('editor.tabActionCloseVisibility') !== true) {
      try {
        await workbenchConfig.update('editor.tabActionCloseVisibility', true, vscode.ConfigurationTarget.Global);
      } catch (err) {
        console.warn('Unable to update workbench.editor.tabActionCloseVisibility:', err);
      }
    }
  }

  // Ensure tab icons are enabled
  if (workbenchConfig.get<boolean>('editor.showIcons') !== true) {
    try {
      await workbenchConfig.update('editor.showIcons', true, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.showIcons:', err);
    }
  }

  // Highlight modified tabs
  if (workbenchConfig.get<boolean>('editor.highlightModifiedTabs') !== true) {
    try {
      await workbenchConfig.update('editor.highlightModifiedTabs', true, vscode.ConfigurationTarget.Global);
    } catch (err) {
      console.warn('Unable to update workbench.editor.highlightModifiedTabs:', err);
    }
  }

  // Ensure harmonious, clearly visible browser-style tab colors are applied immediately
  try {
    const existingCustomizations = workbenchConfig.get<Record<string, unknown>>('colorCustomizations') || {};
    const lightThemeKey = `[${THEME_NAME}]`;
    const darkThemeKey = `[${DARK_THEME_NAME}]`;
    const currentLightCustomizations = (existingCustomizations[lightThemeKey] as Record<string, string>) || {};
    const currentDarkCustomizations = (existingCustomizations[darkThemeKey] as Record<string, string>) || {};

    const activeFg = currentLightCustomizations['tab.activeForeground'];
    const activeText = (activeFg && activeFg !== '#ffffff') ? activeFg : '#0f172a';

    const browserTabColors: Record<string, string> = {
      'editorGroupHeader.tabsBackground': '#e2e8f0',
      'editorGroupHeader.tabsBorder': '#00000000',
      'editorGroupHeader.border': '#00000000',
      'editorGroup.border': '#e2e8f0',
      'tab.activeBackground': '#ffffff',
      'tab.activeForeground': activeText,
      'tab.activeBorder': '#ffffff',
      'tab.selectedBackground': '#ffffff',
      'tab.selectedForeground': activeText,
      'tab.activeBorderTop': '#00000000',
      'tab.selectedBorderTop': '#00000000',
      'tab.inactiveBackground': '#e2e8f0',
      'tab.inactiveForeground': '#475569',
      'tab.border': '#00000000',
      'tab.unfocusedActiveBackground': '#ffffff',
      'tab.unfocusedActiveForeground': activeText,
      'tab.unfocusedActiveBorder': '#ffffff',
      'tab.unfocusedActiveBorderTop': '#00000000',
      'tab.unfocusedSelectedBackground': '#ffffff',
      'tab.unfocusedSelectedForeground': activeText,
      'tab.unfocusedInactiveBackground': '#e2e8f0',
      'tab.unfocusedInactiveForeground': '#64748b',
      'tab.lastPinnedBorder': '#00000000',
      'tab.activeModifiedBorder': '#00000000',
      'tab.inactiveModifiedBorder': '#00000000',
      'tab.unfocusedActiveModifiedBorder': '#00000000',
      'tab.unfocusedInactiveModifiedBorder': '#00000000',
      'tab.dragAndDropBorder': currentLightCustomizations['tab.dragAndDropBorder'] || '#0f172a',
      'tab.hoverBackground': '#f1f5f9',
      'tab.hoverForeground': '#0f172a',
      'tab.hoverBorder': '#e2e8f0',
      'tab.unfocusedHoverBackground': '#f1f5f9',
      'tab.unfocusedHoverForeground': '#0f172a',
      'tab.unfocusedHoverBorder': '#e2e8f0',
      'list.activeSelectionBackground': '#e2e8f0',
      'list.activeSelectionForeground': '#0f172a',
      'list.activeSelectionIconForeground': '#0f172a',
      'list.inactiveSelectionBackground': '#00000000',
      'list.inactiveSelectionForeground': '#0f172a',
      'list.inactiveSelectionIconForeground': '#0f172a',
      'list.focusBackground': '#e2e8f0',
      'list.focusForeground': '#0f172a',
      'list.focusOutline': '#00000000',
      'list.focusAndSelectionOutline': '#00000000',
      'list.hoverBackground': '#e2e8f0',
      'list.hoverForeground': '#0f172a',
      'list.highlightForeground': '#0f172a',
      'list.focusHighlightForeground': '#0f172a',
      'statusBar.background': '#ffffff',
      'statusBar.foreground': '#475569',
      'statusBar.border': '#e2e8f0',
      'statusBar.debuggingBackground': '#ffffff',
      'statusBar.debuggingForeground': '#475569',
      'statusBar.debuggingBorder': '#e2e8f0',
      'statusBar.noFolderBackground': '#ffffff',
      'statusBar.noFolderForeground': '#475569',
      'statusBar.noFolderBorder': '#e2e8f0',
      'statusBarItem.hoverBackground': '#f1f5f9',
      'statusBarItem.hoverForeground': '#0f172a',
      'statusBarItem.activeBackground': '#e2e8f0',
      'statusBarItem.remoteBackground': '#f1f5f9',
      'statusBarItem.remoteForeground': '#0f172a',
    };

    const browserTabDarkColors: Record<string, string> = {
      'editorGroupHeader.tabsBackground': '#020617',
      'editorGroupHeader.tabsBorder': '#00000000',
      'editorGroupHeader.border': '#00000000',
      'editorGroup.border': '#1e293b',
      'tab.activeBackground': '#0f172a',
      'tab.activeForeground': '#f8fafc',
      'tab.activeBorder': '#0f172a',
      'tab.selectedBackground': '#0f172a',
      'tab.selectedForeground': '#f8fafc',
      'tab.activeBorderTop': '#00000000',
      'tab.selectedBorderTop': '#00000000',
      'tab.inactiveBackground': '#020617',
      'tab.inactiveForeground': '#94a3b8',
      'tab.border': '#00000000',
      'tab.unfocusedActiveBackground': '#0f172a',
      'tab.unfocusedActiveForeground': '#f8fafc',
      'tab.unfocusedActiveBorder': '#0f172a',
      'tab.unfocusedActiveBorderTop': '#00000000',
      'tab.unfocusedSelectedBackground': '#0f172a',
      'tab.unfocusedSelectedForeground': '#f8fafc',
      'tab.unfocusedInactiveBackground': '#020617',
      'tab.unfocusedInactiveForeground': '#64748b',
      'tab.lastPinnedBorder': '#00000000',
      'tab.activeModifiedBorder': '#00000000',
      'tab.inactiveModifiedBorder': '#00000000',
      'tab.unfocusedActiveModifiedBorder': '#00000000',
      'tab.unfocusedInactiveModifiedBorder': '#00000000',
      'tab.dragAndDropBorder': '#38bdf8',
      'tab.hoverBackground': '#1e293b',
      'tab.hoverForeground': '#f8fafc',
      'tab.hoverBorder': '#334155',
      'tab.unfocusedHoverBackground': '#1e293b',
      'tab.unfocusedHoverForeground': '#f8fafc',
      'tab.unfocusedHoverBorder': '#334155',
      'list.activeSelectionBackground': '#1e293b',
      'list.activeSelectionForeground': '#f8fafc',
      'list.activeSelectionIconForeground': '#f8fafc',
      'list.inactiveSelectionBackground': '#00000000',
      'list.inactiveSelectionForeground': '#f8fafc',
      'list.inactiveSelectionIconForeground': '#f8fafc',
      'list.focusBackground': '#1e293b',
      'list.focusForeground': '#f8fafc',
      'list.focusOutline': '#00000000',
      'list.focusAndSelectionOutline': '#00000000',
      'list.hoverBackground': '#1e293b',
      'list.hoverForeground': '#f8fafc',
      'list.highlightForeground': '#38bdf8',
      'list.focusHighlightForeground': '#38bdf8',
      'statusBar.background': '#020617',
      'statusBar.foreground': '#94a3b8',
      'statusBar.border': '#1e293b',
    };

    let hasChanges = false;
    for (const [key, val] of Object.entries(browserTabColors)) {
      if (currentLightCustomizations[key] !== val) {
        hasChanges = true;
        break;
      }
    }
    if (!hasChanges) {
      for (const [key, val] of Object.entries(browserTabDarkColors)) {
        if (currentDarkCustomizations[key] !== val) {
          hasChanges = true;
          break;
        }
      }
    }

    // Clean up any stale top-level list selection or tab customizations if present
    const staleKeys = [
      'tab.activeBackground',
      'tab.activeForeground',
      'tab.activeBorder',
      'tab.selectedBackground',
      'tab.selectedForeground',
      'tab.unfocusedActiveBackground',
      'tab.unfocusedActiveForeground',
      'tab.unfocusedSelectedBackground',
      'tab.unfocusedSelectedForeground',
      'tab.hoverBackground',
      'tab.hoverForeground',
      'list.activeSelectionBackground',
      'list.activeSelectionForeground',
      'list.activeSelectionIconForeground',
      'list.inactiveSelectionBackground',
      'list.inactiveSelectionForeground',
      'list.inactiveSelectionIconForeground',
      'list.focusBackground',
      'list.focusForeground',
      'statusBar.background',
      'statusBar.foreground',
      'statusBar.border',
      'statusBar.debuggingBackground',
      'statusBar.debuggingForeground',
      'statusBar.debuggingBorder',
      'statusBar.noFolderBackground',
      'statusBar.noFolderForeground',
      'statusBar.noFolderBorder',
      'statusBarItem.hoverBackground',
      'statusBarItem.hoverForeground',
      'statusBarItem.activeBackground',
      'statusBarItem.remoteBackground',
      'statusBarItem.remoteForeground',
    ];
    for (const key of staleKeys) {
      if (key in existingCustomizations) {
        delete existingCustomizations[key];
        hasChanges = true;
      }
    }

    if (hasChanges) {
      const updatedCustomizations = {
        ...existingCustomizations,
        [lightThemeKey]: {
          ...currentLightCustomizations,
          ...browserTabColors,
        },
        [darkThemeKey]: {
          ...currentDarkCustomizations,
          ...browserTabDarkColors,
        },
      };
      await workbenchConfig.update('colorCustomizations', updatedCustomizations, vscode.ConfigurationTarget.Global);
    }
  } catch (err) {
    console.warn('Unable to update workbench.colorCustomizations for tabs:', err);
  }
}

/**
 * Sets larger text size, line height, and tree spacing for senior / non-technical users.
 */
async function enforceAccessibilitySettings(): Promise<void> {
  try {
    const windowConfig = vscode.workspace.getConfiguration('window');
    // Zoom level 1 increases UI, tab height, and icon size for comfortable viewing (VS Code default is 0)
    const currentZoom = windowConfig.get<number>('zoomLevel');
    if (currentZoom === undefined || currentZoom < 1) {
      await windowConfig.update('zoomLevel', 1, vscode.ConfigurationTarget.Global);
    }

    // Ensure comfortable tree row indent
    const workbenchConfig = vscode.workspace.getConfiguration('workbench');
    const treeIndent = workbenchConfig.get<number>('tree.indent');
    if (treeIndent === undefined || treeIndent < 16) {
      await workbenchConfig.update('tree.indent', 16, vscode.ConfigurationTarget.Global);
    }

    // Set readable editor font size
    const editorConfig = vscode.workspace.getConfiguration('editor');
    const editorFontSize = editorConfig.get<number>('fontSize');
    if (editorFontSize === undefined || editorFontSize < 16) {
      await editorConfig.update('fontSize', 16, vscode.ConfigurationTarget.Global);
    }
    const editorLineHeight = editorConfig.get<number>('lineHeight');
    if (editorLineHeight === undefined || editorLineHeight < 24) {
      await editorConfig.update('lineHeight', 24, vscode.ConfigurationTarget.Global);
    }
  } catch (err) {
    console.warn('Unable to enforce accessibility settings:', err);
  }
}

/**
 * Enforces autosaving files by default (files.autoSave: afterDelay, files.autoSaveDelay: 1000).
 */
async function enforceAutoSave(): Promise<void> {
  try {
    const filesConfig = vscode.workspace.getConfiguration('files');
    const currentAutoSave = filesConfig.get<string>('autoSave');
    if (currentAutoSave !== 'afterDelay' && currentAutoSave !== 'onFocusChange' && currentAutoSave !== 'onWindowChange') {
      await filesConfig.update('autoSave', 'afterDelay', vscode.ConfigurationTarget.Global);
    }
  } catch (err) {
    console.warn('Unable to enforce files.autoSave:', err);
  }
}

/**
 * Prompts the user to select a folder from their local file system
 * and opens it as the active workspace in VS Code.
 */
export async function openWorkspaceFolder(): Promise<void> {
  try {
    const uris = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: t('Ordner auswählen'),
      title: t('Arbeitsordner auswählen'),
    });

    if (uris && uris.length > 0) {
      await vscode.commands.executeCommand('vscode.openFolder', uris[0]);
    }
  } catch (error) {
    console.warn('showOpenDialog failed, falling back to workbench command:', error);
    try {
      await vscode.commands.executeCommand('workbench.action.files.openFolder');
    } catch {
      await vscode.commands.executeCommand('workbench.action.files.openFileFolder');
    }
  }
}

/**
 * Creates a new file in the specified directory or workspace root and opens it.
 */
export async function createNewFile(targetFolderUri?: vscode.Uri): Promise<void> {
  let targetDir = targetFolderUri?.fsPath;

  if (!targetDir) {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      vscode.window.showWarningMessage(
        t('Bitte öffnen Sie zuerst einen Ordner, um eine Datei zu erstellen.')
      );
      return;
    }
    targetDir = folders[0].uri.fsPath;
  }

  const defaultPrefix = getDefaultDatePrefix();

  const fileName = await vscode.window.showInputBox({
    prompt: t('Dateinamen eingeben (z. B. aufgabe.md)'),
    value: defaultPrefix,
    valueSelection: [defaultPrefix.length, defaultPrefix.length],
    placeHolder: `${defaultPrefix}aufgabe.md`,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return t('Der Dateiname darf nicht leer sein.');
      }
      if (/[/\\?%*:|"<>]/g.test(trimmed)) {
        return t('Der Dateiname enthält ungültige Zeichen.');
      }
      return null;
    },
  });

  if (!fileName || !fileName.trim()) {
    return;
  }

  const resolvedFileName = ensureDefaultExtension(fileName.trim());
  const filePath = path.join(targetDir, resolvedFileName);
  const fileUri = vscode.Uri.file(filePath);

  try {
    // Check if file already exists
    try {
      await vscode.workspace.fs.stat(fileUri);
      vscode.window.showErrorMessage(
        t('Eine Datei mit diesem Namen existiert bereits.')
      );
      return;
    } catch {
      // File does not exist, proceed
    }

    // Write empty file
    await vscode.workspace.fs.writeFile(fileUri, new Uint8Array());

    // Open file in editor (opens in custom markdown editor by default if .md)
    await vscode.commands.executeCommand('vscode.open', fileUri);
  } catch (error) {
    vscode.window.showErrorMessage(
      t('Fehler beim Erstellen der Datei: {0}', String(error))
    );
  }
}

/**
 * Creates a new folder in the specified directory or workspace root.
 */
export async function createNewFolder(targetFolderUri?: vscode.Uri): Promise<void> {
  let targetDir = targetFolderUri?.fsPath;

  if (!targetDir) {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      vscode.window.showWarningMessage(
        t('Bitte öffnen Sie zuerst einen Ordner, um einen Ordner zu erstellen.')
      );
      return;
    }
    targetDir = folders[0].uri.fsPath;
  }

  const folderName = await vscode.window.showInputBox({
    prompt: t('Ordnernamen eingeben'),
    placeHolder: 'neuer-ordner',
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return t('Der Ordnername darf nicht leer sein.');
      }
      if (/[/\\?%*:|"<>]/g.test(trimmed)) {
        return t('Der Ordnername enthält ungültige Zeichen.');
      }
      return null;
    },
  });

  if (!folderName || !folderName.trim()) {
    return;
  }

  const folderPath = path.join(targetDir, folderName.trim());
  const folderUri = vscode.Uri.file(folderPath);

  try {
    // Check if folder or file already exists
    try {
      await vscode.workspace.fs.stat(folderUri);
      vscode.window.showErrorMessage(
        t('Ein Ordner oder eine Datei mit diesem Namen existiert bereits.')
      );
      return;
    } catch {
      // Element does not exist, proceed
    }

    // Create directory
    await vscode.workspace.fs.createDirectory(folderUri);
  } catch (error) {
    vscode.window.showErrorMessage(
      t('Fehler beim Erstellen des Ordners: {0}', String(error))
    );
  }
}

/**
 * Resolves the URI of the currently active document or tab.
 */
export function getActiveDocumentUri(): vscode.Uri | undefined {
  const activeTab = vscode.window.tabGroups?.activeTabGroup?.activeTab;
  if (activeTab) {
    const tabUri = extractUriFromTab(activeTab);
    if (tabUri && tabUri.scheme === 'file') {
      return tabUri;
    }
  }

  const activeEditor = vscode.window.activeTextEditor;
  if (activeEditor?.document?.uri && activeEditor.document.uri.scheme === 'file') {
    return activeEditor.document.uri;
  }

  return undefined;
}

/**
 * Resolves paths of all documents currently opened in any tab or editor group.
 */
export function getOpenedFilePaths(): string[] {
  const openPaths: string[] = [];
  const seen = new Set<string>();

  for (const group of vscode.window.tabGroups?.all || []) {
    for (const tab of group.tabs) {
      const uri = extractUriFromTab(tab);
      if (uri && uri.scheme === 'file') {
        const norm = path.normalize(uri.fsPath);
        if (!seen.has(norm)) {
          seen.add(norm);
          openPaths.push(norm);
        }
      }
    }
  }

  const activeEditor = vscode.window.activeTextEditor;
  if (activeEditor?.document?.uri && activeEditor.document.uri.scheme === 'file') {
    const norm = path.normalize(activeEditor.document.uri.fsPath);
    if (!seen.has(norm)) {
      seen.add(norm);
      openPaths.push(norm);
    }
  }

  return openPaths;
}

let lastPastelFilename: string | undefined;

export function getLastPastelFilename(): string | undefined {
  return lastPastelFilename;
}

export function resetLastPastelFilename(): void {
  lastPastelFilename = undefined;
}

/**
 * Applies the darker shade of the active document's color to the active tab,
 * keeping unselected tabs on the neutral browser backdrop and hover styling invariant.
 */
export async function applyFilePastelHighlight(filename: string): Promise<void> {
  lastPastelFilename = filename;

  try {
    const workbenchConfig = vscode.workspace.getConfiguration('workbench');
    const existingCustomizations = workbenchConfig.get<Record<string, unknown>>('colorCustomizations') || {};
    const lightThemeKey = `[${THEME_NAME}]`;
    const darkThemeKey = `[${DARK_THEME_NAME}]`;
    const currentLightCustomizations = (existingCustomizations[lightThemeKey] as Record<string, string>) || {};
    const currentDarkCustomizations = (existingCustomizations[darkThemeKey] as Record<string, string>) || {};

    const lightColors = getFilePastelColors(filename, false);
    const darkColors = getFilePastelColors(filename, true);

    let hasChanges = false;
    for (const [key, val] of Object.entries(lightColors)) {
      if (currentLightCustomizations[key] !== val) {
        hasChanges = true;
        break;
      }
    }
    if (!hasChanges) {
      for (const [key, val] of Object.entries(darkColors)) {
        if (currentDarkCustomizations[key] !== val) {
          hasChanges = true;
          break;
        }
      }
    }

    if (hasChanges) {
      const updatedCustomizations = {
        ...existingCustomizations,
        [lightThemeKey]: {
          ...currentLightCustomizations,
          ...lightColors,
        },
        [darkThemeKey]: {
          ...currentDarkCustomizations,
          ...darkColors,
        },
      };
      await workbenchConfig.update('colorCustomizations', updatedCustomizations, vscode.ConfigurationTarget.Global);
    }
  } catch (err) {
    console.warn('Unable to update workbench.colorCustomizations for pastel file highlight:', err);
  }
}

/**
 * Applies neutral active tab styling when no file document is active
 * (e.g. settings, welcome pages, or non-file tabs), ensuring tabs never display white text on white.
 */
export async function applyDefaultTabHighlight(): Promise<void> {
  lastPastelFilename = '__default__';

  try {
    const workbenchConfig = vscode.workspace.getConfiguration('workbench');
    const existingCustomizations = workbenchConfig.get<Record<string, unknown>>('colorCustomizations') || {};
    const lightThemeKey = `[${THEME_NAME}]`;
    const darkThemeKey = `[${DARK_THEME_NAME}]`;
    const currentLightCustomizations = (existingCustomizations[lightThemeKey] as Record<string, string>) || {};
    const currentDarkCustomizations = (existingCustomizations[darkThemeKey] as Record<string, string>) || {};

    const defaultLightColors = getDefaultTabColors(false);
    const defaultDarkColors = getDefaultTabColors(true);

    let hasChanges = false;
    for (const [key, val] of Object.entries(defaultLightColors)) {
      if (currentLightCustomizations[key] !== val) {
        hasChanges = true;
        break;
      }
    }
    if (!hasChanges) {
      for (const [key, val] of Object.entries(defaultDarkColors)) {
        if (currentDarkCustomizations[key] !== val) {
          hasChanges = true;
          break;
        }
      }
    }

    if (hasChanges) {
      const updatedCustomizations = {
        ...existingCustomizations,
        [lightThemeKey]: {
          ...currentLightCustomizations,
          ...defaultLightColors,
        },
        [darkThemeKey]: {
          ...currentDarkCustomizations,
          ...defaultDarkColors,
        },
      };
      await workbenchConfig.update('colorCustomizations', updatedCustomizations, vscode.ConfigurationTarget.Global);
    }
  } catch (err) {
    console.warn('Unable to update workbench.colorCustomizations for default tab highlight:', err);
  }
}

/**
 * @deprecated Row selection highlight in tree view has been removed in favor of open-file dots.
 */
export async function revealActiveFileInTree(
  _folderTreeView: vscode.TreeView<FolderItem>,
  _folderTreeProvider: FolderTreeProvider,
  _targetUri: vscode.Uri,
  _force: boolean = false,
  _getLastRevealedPath: () => string | undefined = () => undefined,
  _setLastRevealedPath: (path: string) => void = () => {}
): Promise<boolean> {
  return false;
}

/**
 * Called when the extension is activated.
 * The extension is activated the very first time the command is executed or on startup.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  console.log('Congratulations, your extension "agent-cowork" is now active!');

  // Test-only hook for the real-VS Code end-to-end suite (test/e2e). Only set when the test
  // driver launches VS Code with AGENT_COWORK_E2E=1; never active in normal use.
  if (process.env.AGENT_COWORK_E2E === '1') {
    (globalThis as Record<string, unknown>).__agentCoworkE2E = { vscode, context };
  }

  setCoworkManagerContext(context);

  const config = vscode.workspace.getConfiguration('agentCowork');

  // Suppress VS Code's default welcome page and tabs
  await suppressDefaultWelcome(context);

  const isCoworkActive = isCoworkViewEnabled();
  try {
    await vscode.commands.executeCommand('setContext', 'agentCowork.coworkView', isCoworkActive);
  } catch (err) {
    console.warn('Unable to set context agentCowork.coworkView on startup:', err);
  }

  // Initialize status bar toggle button in the bottom bar
  const coworkStatusBarItem = createCoworkStatusBarItem();
  updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkActive);
  coworkStatusBarItem.show();
  context.subscriptions.push(coworkStatusBarItem);

  // Initialize dark mode status bar toggle button in the bottom bar
  const darkModeStatusBarItem = createDarkModeStatusBarItem();
  updateDarkModeStatusBarItem(darkModeStatusBarItem, isDarkModeEnabled());
  if (isCoworkActive) {
    darkModeStatusBarItem.show();
  } else {
    darkModeStatusBarItem.hide();
  }
  context.subscriptions.push(darkModeStatusBarItem);

  // Apply Cowork view layout or standard layout
  if (isCoworkActive) {
    await enforceTheme();
    const simplifyLayout = config.get<boolean>('simplifyLayout', true);
    if (simplifyLayout) {
      await enforceSimpleLayout();
    }
  } else {
    await applyCoworkView(false);
  }

  // Enforce browser-like tab bar if enabled
  const browserTabs = config.get<boolean>('browserTabs', true);
  if (browserTabs) {
    await enforceBrowserTabBar();
  }

  // Enforce autosave by default if enabled
  const autoSave = config.get<boolean>('autoSave', true);
  if (autoSave) {
    await enforceAutoSave();
  }

  // Register and wire up the custom folder tree view
  const folderTreeProvider = new FolderTreeProvider(context.extensionUri);
  const folderTreeView = vscode.window.createTreeView('agentCowork.folderView', {
    treeDataProvider: folderTreeProvider,
    dragAndDropController: folderTreeProvider,
    showCollapseAll: true,
  });
  folderTreeView.onDidExpandElement((e) => folderTreeProvider.onDidExpandElement(e.element));
  folderTreeView.onDidCollapseElement((e) => folderTreeProvider.onDidCollapseElement(e.element));
  MarkdownEditorProvider.setTreeViewVisible(folderTreeView.visible);
  folderTreeView.onDidChangeVisibility((e) => {
    MarkdownEditorProvider.setTreeViewVisible(e.visible);
  });
  context.subscriptions.push(folderTreeView);

  let revealTimer: NodeJS.Timeout | undefined;

  function syncOpenedFiles(): void {
    const openPaths = getOpenedFilePaths();
    folderTreeProvider.setOpenedPaths(openPaths);
  }

  async function autoRevealActiveFile(uri?: vscode.Uri, _force: boolean = false): Promise<void> {
    syncOpenedFiles();

    const targetUri = uri || getActiveDocumentUri();
    if (!targetUri || targetUri.scheme !== 'file') {
      await applyDefaultTabHighlight();
      updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled());
      return;
    }

    // Apply darker shade of the active document's color to active tab
    const normalizedFsPath = (targetUri.fsPath || '').replace(/\\/g, '/');
    const filename = path.basename(normalizedFsPath) || targetUri.path.split('/').pop() || '';
    await applyFilePastelHighlight(filename);

    const activeHue = getFilenameHue(filename);
    const isDark = isDarkModeEnabled();
    const accentHex = isDark ? getLightShade(activeHue) : getDarkShade(activeHue);
    updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled(), accentHex);
  }

  function queueAutoReveal(uri?: vscode.Uri, delayMs: number = 80, force: boolean = false): void {
    if (revealTimer) {
      clearTimeout(revealTimer);
    }
    revealTimer = setTimeout(() => {
      autoRevealActiveFile(uri, force);
    }, delayMs);
  }

  // Auto-expand tree and highlight active file on any editor or tab switch
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor?.document?.uri) {
        queueAutoReveal(editor.document.uri);
      }
    }),
    vscode.window.tabGroups.onDidChangeTabs(() => {
      queueAutoReveal();
    }),
    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      queueAutoReveal();
    }),
    MarkdownEditorProvider.onDidActiveDocumentChange((uri) => {
      queueAutoReveal(uri);
    }),
    folderTreeView.onDidChangeVisibility((e) => {
      if (e.visible) {
        queueAutoReveal(undefined, 50, true);
      }
    }),
    // When this window gains focus, re-apply the active file's color.
    // Since colorCustomizations is global, the other window may have overwritten
    // our colors while we were unfocused. Reset the cache so the update isn't skipped.
    vscode.window.onDidChangeWindowState((windowState) => {
      if (windowState.focused) {
        resetLastPastelFilename();
        syncOpenedFiles();
        queueAutoReveal(undefined, 50, true);
      }
    })
  );

  // Initial reveal for currently open file on startup
  queueAutoReveal(undefined, 200);

  // Refresh tree when files change on disk
  const fileWatcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
  fileWatcher.onDidCreate(() => {
    folderTreeProvider.refresh();
    queueAutoReveal(undefined, 100, true);
  });
  fileWatcher.onDidDelete(() => {
    folderTreeProvider.refresh();
    queueAutoReveal(undefined, 100, true);
  });
  context.subscriptions.push(fileWatcher);

  // Register Welcome panel command
  const openWelcomeCmd = vscode.commands.registerCommand('agent-cowork.openWelcome', () => {
    WelcomePanel.createOrShow(context.extensionUri);
  });

  // Register helloWorld command with localization
  const helloWorldCmd = vscode.commands.registerCommand('agent-cowork.helloWorld', () => {
    vscode.window.showInformationMessage(t('Hallo von Agent Cowork!'));
  });

  // Register applyTheme command with localization
  const applyThemeCmd = vscode.commands.registerCommand('agent-cowork.applyTheme', async () => {
    await enforceTheme();
    await enforceBrowserTabBar();
    vscode.window.showInformationMessage(t('Agent Cowork Light Theme angewendet!'));
  });

  // Register simplifyLayout command with localization
  const simplifyLayoutCmd = vscode.commands.registerCommand('agent-cowork.simplifyLayout', async () => {
    await enforceSimpleLayout();
    await enforceBrowserTabBar();
    vscode.window.showInformationMessage(
      t('Vereinfachte Ansicht aktiviert! Seitenleisten-Buttons wurden ausgeblendet.')
    );
  });

  // Register openWorkspaceFolder command
  const openWorkspaceFolderCmd = vscode.commands.registerCommand('agent-cowork.openWorkspaceFolder', async () => {
    await openWorkspaceFolder();
  });

  // Register refreshFolderView command
  const refreshFolderViewCmd = vscode.commands.registerCommand('agent-cowork.refreshFolderView', () => {
    folderTreeProvider.refresh();
    queueAutoReveal(undefined, 100, true);
  });

  // Register newFile command (creates at root or prompts)
  const newFileCmd = vscode.commands.registerCommand('agent-cowork.newFile', async () => {
    await createNewFile();
    folderTreeProvider.refresh();
  });

  // Register newFileInFolder command (creates in specific folder item)
  const newFileInFolderCmd = vscode.commands.registerCommand(
    'agent-cowork.newFileInFolder',
    async (item?: FolderItem) => {
      if (item) {
        folderTreeProvider.onDidExpandElement(item);
      }
      await createNewFile(item?.uri);
      folderTreeProvider.refresh();
    }
  );

  // Register newFolder command (creates at root or prompts)
  const newFolderCmd = vscode.commands.registerCommand('agent-cowork.newFolder', async () => {
    await createNewFolder();
    folderTreeProvider.refresh();
  });

  // Register newFolderInFolder command (creates in specific folder item)
  const newFolderInFolderCmd = vscode.commands.registerCommand(
    'agent-cowork.newFolderInFolder',
    async (item?: FolderItem) => {
      if (item) {
        folderTreeProvider.onDidExpandElement(item);
      }
      await createNewFolder(item?.uri);
      folderTreeProvider.refresh();
    }
  );

  // Register coworkWithFile command (links file to AI conversation)
  const coworkWithFileCmd = vscode.commands.registerCommand(
    'agent-cowork.coworkWithFile',
    async (target?: vscode.Uri | FolderItem, options?: CoworkChatOptions) => {
      const uri = target instanceof vscode.Uri ? target : target?.uri;
      await coworkWithFile(uri, options);
    }
  );

  // Register coworkWithFolder command (links folder to AI conversation)
  const coworkWithFolderCmd = vscode.commands.registerCommand(
    'agent-cowork.coworkWithFolder',
    async (target?: vscode.Uri | FolderItem, options?: CoworkChatOptions) => {
      const uri = target instanceof vscode.Uri ? target : target?.uri;
      await coworkWithFolder(uri, options);
    }
  );

  // Register renameItem command
  const renameItemCmd = vscode.commands.registerCommand(
    'agent-cowork.renameItem',
    async (target?: vscode.Uri | FolderItem) => {
      await renameItem(target, () => folderTreeProvider.refresh());
    }
  );

  // Register duplicateItem command
  const duplicateItemCmd = vscode.commands.registerCommand(
    'agent-cowork.duplicateItem',
    async (target?: vscode.Uri | FolderItem) => {
      await duplicateItem(target, () => folderTreeProvider.refresh());
    }
  );

  // Register copyItem command
  const copyItemCmd = vscode.commands.registerCommand(
    'agent-cowork.copyItem',
    async (target?: vscode.Uri | FolderItem) => {
      await copyItem(target);
    }
  );

  // Register cutItem command
  const cutItemCmd = vscode.commands.registerCommand(
    'agent-cowork.cutItem',
    async (target?: vscode.Uri | FolderItem) => {
      await cutItem(target);
    }
  );

  // Register pasteItem command
  const pasteItemCmd = vscode.commands.registerCommand(
    'agent-cowork.pasteItem',
    async (target?: vscode.Uri | FolderItem) => {
      await pasteItem(target, () => folderTreeProvider.refresh());
    }
  );

  // Register deleteItem command
  const deleteItemCmd = vscode.commands.registerCommand(
    'agent-cowork.deleteItem',
    async (target?: vscode.Uri | FolderItem) => {
      await deleteItem(target, () => folderTreeProvider.refresh());
    }
  );

  // Register custom formatted Markdown Editor
  const markdownEditorDisposable = MarkdownEditorProvider.register(context);

  // Register the HTML editor (presentations, one-pagers and reports generated by agents)
  const htmlEditorDisposable = HtmlEditorProvider.register(context);
  const activeHtmlUri = (uri?: vscode.Uri): vscode.Uri | undefined => {
    if (uri instanceof vscode.Uri) return uri;
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input as { uri?: vscode.Uri } | undefined;
    return input?.uri ?? vscode.window.activeTextEditor?.document.uri;
  };
  const openHtmlAsTextCmd = vscode.commands.registerCommand('agent-cowork.openHtmlAsText', async (uri?: vscode.Uri) => {
    const target = activeHtmlUri(uri);
    if (target) await vscode.commands.executeCommand('vscode.openWith', target, 'default');
  });
  const openHtmlEditorCmd = vscode.commands.registerCommand('agent-cowork.openHtmlEditor', async (uri?: vscode.Uri) => {
    const target = activeHtmlUri(uri);
    if (target) await vscode.commands.executeCommand('vscode.openWith', target, HtmlEditorProvider.viewType);
  });

  // Register toggleCoworkView command
  const toggleCoworkViewCmd = vscode.commands.registerCommand(
    'agent-cowork.toggleCoworkView',
    async () => {
      await toggleCoworkView(coworkStatusBarItem, darkModeStatusBarItem);
      const activeUri = getActiveDocumentUri();
      const isDark = isDarkModeEnabled();
      const accent = activeUri
        ? (isDark
            ? getLightShade(getFilenameHue(path.basename(activeUri.fsPath)))
            : getDarkShade(getFilenameHue(path.basename(activeUri.fsPath))))
        : undefined;
      updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled(), accent);
    }
  );

  // Register toggleDarkMode command
  const toggleDarkModeCmd = vscode.commands.registerCommand(
    'agent-cowork.toggleDarkMode',
    async () => {
      await toggleDarkMode(darkModeStatusBarItem, coworkStatusBarItem);
      const activeUri = getActiveDocumentUri();
      let activeHue = 0;
      if (activeUri && activeUri.scheme === 'file') {
        const filename = path.basename(activeUri.fsPath);
        activeHue = getFilenameHue(filename);
        await applyFilePastelHighlight(filename);
      } else {
        await applyDefaultTabHighlight();
      }
      const isDark = isDarkModeEnabled();
      const accent = activeUri && activeUri.scheme === 'file'
        ? (isDark ? getLightShade(activeHue) : getDarkShade(activeHue))
        : undefined;
      updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled(), accent);
    }
  );

  // Register openCoworkTreeView command
  const openCoworkTreeViewCmd = vscode.commands.registerCommand(
    'agent-cowork.openCoworkTreeView',
    async () => {
      await openCoworkTreeView();
    }
  );

  const findCmd = vscode.commands.registerCommand('agent-cowork.find', () => {
    MarkdownEditorProvider.openFind(false);
  });

  const replaceCmd = vscode.commands.registerCommand('agent-cowork.replace', () => {
    MarkdownEditorProvider.openFind(true);
  });

  context.subscriptions.push(
    openWelcomeCmd,
    helloWorldCmd,
    applyThemeCmd,
    simplifyLayoutCmd,
    toggleCoworkViewCmd,
    toggleDarkModeCmd,
    openCoworkTreeViewCmd,
    findCmd,
    replaceCmd,
    openWorkspaceFolderCmd,
    refreshFolderViewCmd,
    newFileCmd,
    newFileInFolderCmd,
    newFolderCmd,
    newFolderInFolderCmd,
    coworkWithFileCmd,
    coworkWithFolderCmd,
    renameItemCmd,
    duplicateItemCmd,
    copyItemCmd,
    cutItemCmd,
    pasteItemCmd,
    deleteItemCmd,
    markdownEditorDisposable,
    htmlEditorDisposable,
    openHtmlAsTextCmd,
    openHtmlEditorCmd,
  );

  // Listen to configuration changes (e.g. language change in editor settings)
  const configWatcher = vscode.workspace.onDidChangeConfiguration(async (e) => {
    if (e.affectsConfiguration('agentCowork.coworkView')) {
      const active = isCoworkViewEnabled();
      updateCoworkStatusBarItem(coworkStatusBarItem, active);
      if (active) {
        darkModeStatusBarItem.show();
      } else {
        darkModeStatusBarItem.hide();
      }
    }
    if (e.affectsConfiguration('agentCowork.darkMode')) {
      const isDark = isDarkModeEnabled();
      updateDarkModeStatusBarItem(darkModeStatusBarItem, isDark);
      if (isCoworkViewEnabled()) {
        await applyCoworkTheme(true);
        const activeUri = getActiveDocumentUri();
        let activeHue = 0;
        if (activeUri && activeUri.scheme === 'file') {
          const filename = path.basename(activeUri.fsPath);
          activeHue = getFilenameHue(filename);
          await applyFilePastelHighlight(filename);
        } else {
          await applyDefaultTabHighlight();
        }
        const accent = activeUri && activeUri.scheme === 'file'
          ? (isDark ? getLightShade(activeHue) : getDarkShade(activeHue))
          : undefined;
        updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled(), accent);
      }
    }
    if (e.affectsConfiguration('agentCowork.language')) {
      MarkdownEditorProvider.notifyLanguageChanged();
      HtmlEditorProvider.notifyLanguageChanged();
      if (WelcomePanel.currentPanel) {
        WelcomePanel.currentPanel.updateLanguage();
      }
      updateCoworkStatusBarItem(coworkStatusBarItem, isCoworkViewEnabled());
    }
  });
  context.subscriptions.push(configWatcher);

  // Show welcome startup page if enabled
  const showWelcomeOnStartup = config.get<boolean>('showWelcomeOnStartup', true);
  if (showWelcomeOnStartup) {
    WelcomePanel.createOrShow(context.extensionUri);
  }
}

/**
 * Called when the extension is deactivated.
 */
export function deactivate(): void {
  // Clean up resources if necessary
}
