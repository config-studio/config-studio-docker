import { isComposeFile, isDockerRelatedFile, parseComposeOutline } from './compose';
import { openMinimalServiceModal, runComposeValidation, toggleDockerSplitPanel } from './ui/dockerPanel';

const PLUGIN_ID = 'docker';

export function initializePlugin(manifest?: { id?: string; name?: string; version?: string }): void {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  if (!cs) {
    console.warn('[Docker Studio] ConfigStudio API not found.');
    return;
  }

  // 1. AST Outline Provider
  if (typeof cs.registerOutlineProvider === 'function') {
    cs.registerOutlineProvider({
      language: 'yaml',
      parse: (content: string, filename: string) => isComposeFile(filename) ? parseComposeOutline(content) : []
    });
  }

  // 2. Toolbar Split Action Button
  cs.registerToolbarButton?.({
    id: `${manifest?.id || PLUGIN_ID}-action`,
    pluginId: manifest?.id || PLUGIN_ID,
    label: 'Docker Compose',
    title: 'Docker & Compose Studio — Split-панель и проверка Compose',
    icon: 'box',
    options: [
      { id: 'panel', label: 'Открыть Docker Split Panel', isDefault: true, onClick: () => toggleDockerSplitPanel() },
      { id: 'validate', label: 'Проверить docker compose config (Warning)', onClick: () => runComposeValidation(true) },
      { id: 'add-service', label: 'Добавить сервис (name/image/net/vol)', onClick: () => openMinimalServiceModal() }
    ],
    onClick: () => toggleDockerSplitPanel()
  });

  // 3. Context Menu for Compose / Docker folders
  cs.registerContextMenu?.({
    id: 'docker-open-panel-ctx',
    pluginId: PLUGIN_ID,
    label: '🐳 Открыть в Docker & Compose Studio',
    group: 'tools',
    fileMatches: ['.yml', '.yaml', 'Dockerfile'],
    onClick: () => toggleDockerSplitPanel()
  });

  cs.registerContextMenu?.({
    id: 'docker-validate-ctx',
    pluginId: PLUGIN_ID,
    label: '✓ Проверить docker compose config',
    group: 'tools',
    fileMatches: ['.yml', '.yaml'],
    onClick: () => runComposeValidation(true)
  });

  // 4. Non-blocking Validation on Save & Open
  cs.onFileSave?.((file: any) => {
    if (isDockerRelatedFile(file?.path || file?.name)) {
      runComposeValidation(false);
    }
  });
  cs.onFileOpen?.((file: any) => {
    if (isComposeFile(file?.path || file?.name)) {
      setTimeout(() => runComposeValidation(false), 180);
    }
  });

  console.log('[Docker & Compose Studio v1.0.0] Loaded.');
}

if (typeof window !== 'undefined') {
  initializePlugin();
}
