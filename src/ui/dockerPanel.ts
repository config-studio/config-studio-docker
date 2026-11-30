import {
  appendMinimalService,
  isComposeFile,
  lintComposeOffline,
  parseDockerComposeErrors,
  parseDockerPsJsonLines
} from '../compose';
import { checkDockerAvailability, executeOnTarget, listExecTargets } from '../exec';
import { ComposeWarning, ContainerInfo, DockerAvailability, ExecTarget } from '../types';

const PLUGIN_ID = 'docker';
let panelOpen = false;
let selectedTarget: ExecTarget | null = null;
let dockerStatus: DockerAvailability | null = null;
let containers: ContainerInfo[] = [];
let discoveredStacks: string[] = [];
let selectedComposePath = '';
let lastCommandLog = '';

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function shellQuote(val: string): string {
  return `'${val.replace(/'/g, "'\\''")}'`;
}

function encodeUtf8Base64(text: string): string {
  if (typeof btoa !== 'function' || typeof TextEncoder === 'undefined') return '';
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function getShellEscapedDir(composePath: string): string {
  const parts = composePath.replace(/\\/g, '/').split('/');
  parts.pop();
  return parts.join('/') || '.';
}

export async function runComposeValidation(showToast = false): Promise<ComposeWarning[]> {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  const editor = cs?.getEditor?.();
  const monaco = cs?.getMonaco?.();
  const model = editor?.getModel?.();
  const file = cs?.getActiveFile?.();
  if (!editor || !monaco || !model || !file || !isComposeFile(file.path || file.name)) return [];

  const content = model.getValue();
  const offlineWarnings = lintComposeOffline(content);

  const targets = await listExecTargets(PLUGIN_ID);
  const target = selectedTarget || targets[0];
  let cliWarnings: ComposeWarning[] = [];

  try {
    const avail = await checkDockerAvailability(PLUGIN_ID, target);
    dockerStatus = avail;
    if (avail.available && avail.composeAvailable) {
      const b64 = encodeUtf8Base64(content);
      const cmd = b64
        ? `printf '%s' ${shellQuote(b64)} | base64 -d | docker compose -f - config --quiet`
        : `docker compose -f ${shellQuote(file.path || file.name)} config --quiet`;
      const res = await executeOnTarget(PLUGIN_ID, target, cmd);
      if (res.exitCode !== 0) {
        cliWarnings = parseDockerComposeErrors(res.stderr || res.stdout || res.error || '');
      }
    } else if (showToast) {
      cs.showNotification?.(`Docker недоступен на ${target.label}: выполнена только локальная YAML-проверка`, 'warning');
    }
  } catch (_) {}

  const allWarnings = [...offlineWarnings, ...cliWarnings];
  const markers = allWarnings.map(w => ({
    startLineNumber: w.line,
    startColumn: w.column,
    endLineNumber: w.line,
    endColumn: 200,
    message: w.message,
    severity: monaco.MarkerSeverity ? monaco.MarkerSeverity.Warning : 4
  }));
  monaco.editor.setModelMarkers(model, 'docker-compose-validator', markers);

  if (showToast) {
    if (allWarnings.length > 0) {
      cs.showNotification?.(`Обнаружены предупреждения Compose (${allWarnings.length}) — файл может не запуститься`, 'warning');
    } else {
      cs.showNotification?.('docker compose config: конфигурация корректна', 'success');
    }
  }
  return allWarnings;
}

export function openMinimalServiceModal(onUpdated?: () => void): void {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  const modal = cs.ui.renderModal({
    id: 'cs-docker-service-modal',
    title: 'Конструктор сервиса Compose',
    subtitle: 'Минимальная форма: name, image, network, volume',
    size: 'md',
    showFooter: true,
    footerJustify: 'end'
  });

  modal.bodyEl.className = 'p-5 space-y-3 text-xs';
  modal.bodyEl.innerHTML = `
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">Имя сервиса (name) *</label>
      <input id="dc-svc-name" type="text" placeholder="redis" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">Образ (image) *</label>
      <input id="dc-svc-image" type="text" placeholder="redis:7-alpine" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">Сеть (network)</label>
      <input id="dc-svc-net" type="text" placeholder="app-net" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">Том (volume)</label>
      <input id="dc-svc-vol" type="text" placeholder="./data:/data" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
  `;

  modal.footerEl.innerHTML = `
    <div class="flex justify-end gap-2 w-full">
      <button id="dc-svc-cancel" class="px-3 py-1.5 rounded-lg bg-base-surface border border-base-border text-[var(--text-primary)] text-xs cursor-pointer">Отмена</button>
      <button id="dc-svc-submit" class="px-4 py-1.5 rounded-lg bg-accent text-slate-950 font-bold text-xs cursor-pointer">Добавить в YAML</button>
    </div>
  `;

  modal.footerEl.querySelector('#dc-svc-cancel')?.addEventListener('click', () => modal.close());
  modal.footerEl.querySelector('#dc-svc-submit')?.addEventListener('click', () => {
    const name = (modal.bodyEl.querySelector('#dc-svc-name') as HTMLInputElement).value.trim();
    const image = (modal.bodyEl.querySelector('#dc-svc-image') as HTMLInputElement).value.trim();
    const network = (modal.bodyEl.querySelector('#dc-svc-net') as HTMLInputElement).value.trim();
    const volume = (modal.bodyEl.querySelector('#dc-svc-vol') as HTMLInputElement).value.trim();
    if (!name || !image) {
      cs.showNotification?.('Укажите имя сервиса и image', 'error');
      return;
    }
    const editor = cs.getEditor?.();
    const current = editor?.getValue?.() ?? cs.getActiveContent?.() ?? '';
    const updated = appendMinimalService(current, { name, image, network, volume });
    if (editor?.setValue) editor.setValue(updated);
    else cs.setActiveContent?.(updated);

    cs.showNotification?.(`Сервис «${name}» добавлен в Compose`, 'success');
    modal.close();
    onUpdated?.();
  });
}

export async function toggleDockerSplitPanel(): Promise<void> {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  panelOpen = !panelOpen;

  cs.toggleSplitPanel({
    id: 'docker-compose-split-panel',
    pluginId: PLUGIN_ID,
    title: 'Docker & Compose Studio',
    icon: 'box',
    open: panelOpen,
    render: (container: HTMLElement) => renderDockerPanel(container)
  });
}

async function renderDockerPanel(container: HTMLElement): Promise<void> {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  const targets = await listExecTargets(PLUGIN_ID);
  if (!selectedTarget) selectedTarget = targets[0];

  const activeFile = cs?.getActiveFile?.();
  if (!selectedComposePath && activeFile && isComposeFile(activeFile.path || activeFile.name)) {
    selectedComposePath = activeFile.path || activeFile.name;
  }

  try {
    const settings = await cs.getPluginSettings?.(PLUGIN_ID).catch(() => ({})) || {};
    const patterns = (settings.composeSearchPatterns || '**/docker-compose.yml,**/docker-compose.yaml,**/compose.yml,**/compose.yaml')
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
    const res = await cs.fs?.batchRead?.({ patterns, maxFiles: 50 });
    discoveredStacks = Object.keys(res?.files || {});
    if (!selectedComposePath && discoveredStacks.length > 0) {
      selectedComposePath = discoveredStacks[0];
    }
  } catch (_) {}

  const controllers: Array<{ destroy?: () => void }> = [];
  const cleanup = () => {
    while (controllers.length > 0) controllers.pop()?.destroy?.();
  };

  const refreshState = async () => {
    dockerStatus = await checkDockerAvailability(PLUGIN_ID, selectedTarget!);
    if (dockerStatus.available) {
      const fileFlag = selectedComposePath ? `-f ${shellQuote(selectedComposePath)}` : '';
      const cmd = selectedComposePath
        ? `docker compose ${fileFlag} ps --format json 2>/dev/null || docker ps --format '{{json .}}'`
        : `docker ps --format '{{json .}}'`;
      const ps = await executeOnTarget(PLUGIN_ID, selectedTarget!, cmd);
      containers = parseDockerPsJsonLines(ps.stdout);
    } else {
      containers = [];
    }
    paint();
  };

  const runComposeAction = async (subCmd: string) => {
    if (!selectedTarget) return;
    if (!dockerStatus?.available) {
      await refreshState();
      if (!dockerStatus?.available) {
        cs.showNotification?.('Docker недоступен на выбранной машине', 'error');
        return;
      }
    }
    const targetFile = selectedComposePath || activeFile?.path || activeFile?.name || 'docker-compose.yml';
    const dir = getShellEscapedDir(targetFile);
    const baseName = targetFile.split(/[\\/]/).pop() || 'docker-compose.yml';
    const cmd = `cd ${shellQuote(dir)} && docker compose -f ${shellQuote(baseName)} ${subCmd}`;
    lastCommandLog = `$ ${cmd}\nВыполняется...`;
    paint();
    const res = await executeOnTarget(PLUGIN_ID, selectedTarget, cmd);
    lastCommandLog = `$ ${cmd}\nExit: ${res.exitCode}\n${res.stdout}\n${res.stderr}`.trim();
    await refreshState();
  };

  const paint = () => {
    cleanup();
    container.innerHTML = '';
    const root = document.createElement('div');
    root.className = 'cs-docker-panel flex flex-col h-full w-full text-xs select-none';

    const availBadge = dockerStatus === null
      ? '<span class="px-2 py-0.5 rounded bg-base-surface text-[var(--text-muted)]">Проверка...</span>'
      : dockerStatus.available
        ? `<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-semibold" title="${escapeHtml(dockerStatus.versionText)}">● Docker OK</span>`
        : `<span class="px-2 py-0.5 rounded bg-red-500/20 text-red-400 font-semibold" title="${escapeHtml(dockerStatus.error || '')}">✕ Docker недоступен</span>`;

    root.innerHTML = `
      <div class="cs-docker-bar p-2.5 space-y-2 shrink-0">
        <div class="flex flex-wrap items-center gap-2">
          <div id="dc-target-host" style="min-width: 170px;"></div>
          ${availBadge}
          <button id="dc-probe-btn" class="px-2 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer ml-auto">↻ Проверить</button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <div id="dc-stack-host" class="flex-1 min-w-0"></div>
          <button id="dc-btn-open" class="px-2 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer shrink-0" title="Открыть файл в редакторе">📄</button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <button id="dc-btn-up" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold cursor-pointer">▶ Up -d</button>
          <button id="dc-btn-down" class="px-2.5 py-1 rounded bg-red-500/20 text-red-300 border border-red-500/30 font-semibold cursor-pointer">⏹ Down</button>
          <button id="dc-btn-restart" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer">🔄 Restart</button>
          <button id="dc-btn-pull" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer">⬇ Pull</button>
          <button id="dc-btn-lint" class="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 cursor-pointer">✓ Test Config</button>
          <button id="dc-btn-add" class="px-2.5 py-1 rounded bg-accent text-slate-950 font-bold cursor-pointer ml-auto">+ Сервис</button>
        </div>
      </div>

      <div id="dc-body-scroll-host" class="flex-1 min-h-0"></div>
    `;

    container.appendChild(root);

    controllers.push(
      cs.ui.renderDropdown(root.querySelector('#dc-target-host') as HTMLElement, {
        size: 'sm',
        value: String(Math.max(0, targets.indexOf(selectedTarget!))),
        options: targets.map((t, i) => ({
          value: String(i),
          label: t.label,
          badge: t.mode.toUpperCase(),
          badgeColor: t.mode === 'local' ? 'blue' : t.mode === 'ssh' ? 'purple' : 'green'
        })),
        onChange: (val: string) => {
          selectedTarget = targets[Number(val)] || targets[0];
          refreshState();
        }
      })
    );

    const stackOptions = discoveredStacks.length > 0
      ? discoveredStacks.map(p => ({ value: p, label: p }))
      : [{ value: selectedComposePath || 'docker-compose.yml', label: selectedComposePath || 'Текущий Compose' }];

    controllers.push(
      cs.ui.renderDropdown(root.querySelector('#dc-stack-host') as HTMLElement, {
        size: 'sm',
        searchable: stackOptions.length > 5,
        value: selectedComposePath || stackOptions[0]?.value,
        options: stackOptions,
        onChange: (val: string) => {
          selectedComposePath = val;
          refreshState();
        }
      })
    );

    const scrollCtrl = cs.ui.renderScrollArea(root.querySelector('#dc-body-scroll-host') as HTMLElement, {
      orientation: 'vertical',
      className: 'h-full p-3'
    });
    controllers.push(scrollCtrl);

    scrollCtrl.contentEl.className = 'space-y-3';
    scrollCtrl.contentEl.innerHTML = `
      <div>
        <div class="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">Контейнеры (${containers.length})</div>
        ${containers.length === 0 ? `
          <div class="p-3 rounded-xl border border-base-border bg-base text-[var(--text-muted)] text-center">
            ${dockerStatus && !dockerStatus.available ? escapeHtml(dockerStatus.error || 'Docker недоступен') : 'Активных контейнеров не найдено'}
          </div>
        ` : `
          <div class="space-y-1.5">
            ${containers.map(c => `
              <div class="cs-docker-card p-2.5 rounded-xl flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-bold text-[var(--text-primary)] truncate">${escapeHtml(c.name)} <span class="font-normal text-[10px] text-[var(--text-muted)]">(${escapeHtml(c.image)})</span></div>
                  <div class="text-[11px] font-mono ${c.state === 'running' ? 'text-emerald-400' : 'text-amber-400'} truncate">${escapeHtml(c.status)} ${c.ports ? '• ' + escapeHtml(c.ports) : ''}</div>
                </div>
                <button data-logs="${escapeHtml(c.name)}" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border shrink-0 cursor-pointer">📜 Логи</button>
              </div>
            `).join('')}
          </div>
        `}
      </div>
      ${lastCommandLog ? `
        <div>
          <div class="text-[11px] font-semibold text-[var(--text-muted)] mb-1">Последний вывод Compose</div>
          <div id="dc-cmd-log-host"></div>
        </div>
      ` : ''}
    `;

    const logHost = scrollCtrl.contentEl.querySelector('#dc-cmd-log-host') as HTMLElement | null;
    if (logHost && lastCommandLog) {
      const logScroll = cs.ui.renderScrollArea(logHost, {
        orientation: 'both',
        maxHeight: '160px',
        className: 'rounded-xl bg-black/50 border border-base-border'
      });
      controllers.push(logScroll);
      logScroll.contentEl.innerHTML = `<pre class="p-2.5 font-mono text-[11px] whitespace-pre-wrap">${escapeHtml(lastCommandLog)}</pre>`;
    }

    root.querySelector('#dc-btn-open')?.addEventListener('click', () => {
      if (selectedComposePath) cs.openFile?.(selectedComposePath);
    });
    root.querySelector('#dc-probe-btn')?.addEventListener('click', () => refreshState());
    root.querySelector('#dc-btn-up')?.addEventListener('click', () => runComposeAction('up -d'));
    root.querySelector('#dc-btn-down')?.addEventListener('click', () => runComposeAction('down'));
    root.querySelector('#dc-btn-restart')?.addEventListener('click', () => runComposeAction('restart'));
    root.querySelector('#dc-btn-pull')?.addEventListener('click', () => runComposeAction('pull'));
    root.querySelector('#dc-btn-lint')?.addEventListener('click', () => runComposeValidation(true));
    root.querySelector('#dc-btn-add')?.addEventListener('click', () => openMinimalServiceModal());

    (scrollCtrl.contentEl as HTMLElement).querySelectorAll('[data-logs]').forEach((btn: Element) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-logs') || '';
        cs.logs?.openStream?.({
          id: `docker-logs-${name}`,
          title: `Docker: ${name}`,
          source: 'docker',
          cmd: `docker logs -f --tail 150 ${shellQuote(name)}`,
          hostId: selectedTarget?.mode !== 'local' ? selectedTarget?.hostId : undefined
        });
      });
    });
  };

  paint();
  refreshState();
}
