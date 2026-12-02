import { encodeUtf8Base64, escapeHtml, getCS, shellQuote, type ExecTarget } from '@config-studio/plugin-sdk';
import {
  appendMinimalService,
  isComposeFile,
  lintComposeOffline,
  parseDockerComposeErrors,
  parseDockerPsJsonLines
} from '../compose';
import { ComposeWarning, ContainerInfo, DockerAvailability } from '../types';

const PLUGIN_ID = 'docker';
let panelOpen = false;
let selectedTarget: ExecTarget | null = null;
let dockerStatus: DockerAvailability | null = null;
let containers: ContainerInfo[] = [];
let discoveredStacks: string[] = [];
let selectedComposePath = '';
let lastCommandLog = '';

async function checkDockerAvailability(pluginId: string, target: ExecTarget): Promise<DockerAvailability> {
  const cs = getCS();
  if (!cs) {
    return { available: false, composeAvailable: false, versionText: '', error: 'ConfigStudio API недоступен' };
  }
  try {
    const res = await cs.targets.exec(
      pluginId,
      target,
      'command -v docker >/dev/null 2>&1 && docker --version && docker compose version'
    );
    if (res.exitCode !== 0) {
      return {
        available: false,
        composeAvailable: false,
        versionText: '',
        error: res.stderr || res.error || 'Docker CLI или plugin compose не найден на машине',
      };
    }
    const lines = res.stdout.trim().split('\n').filter(Boolean);
    return {
      available: true,
      composeAvailable: lines.length >= 2 || /compose/i.test(res.stdout),
      versionText: lines.join(' • '),
    };
  } catch (err: any) {
    return { available: false, composeAvailable: false, versionText: '', error: err?.message || String(err) };
  }
}

function getShellEscapedDir(composePath: string): string {
  const parts = composePath.replace(/\\/g, '/').split('/');
  parts.pop();
  return parts.join('/') || '.';
}

export async function runComposeValidation(showToast = false): Promise<ComposeWarning[]> {
  const cs = getCS();
  const editor = cs?.getEditor?.();
  const monaco = cs?.getMonaco?.();
  const model = editor?.getModel?.();
  const file = cs?.getActiveFile?.();
  if (!cs || !editor || !monaco || !model || !file || !isComposeFile(file.path || file.name)) return [];

  const content = model.getValue();
  const offlineWarnings = lintComposeOffline(content);

  const targets = await cs.targets.list(PLUGIN_ID);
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
      const res = await cs.targets.exec(PLUGIN_ID, target, cmd);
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
  const cs = getCS();
  if (!cs) return;
  const controllers: Array<{ destroy?: () => void }> = [];
  const cleanup = () => {
    while (controllers.length > 0) controllers.pop()?.destroy?.();
  };

  const modal = cs.ui.renderModal({
    id: 'cs-docker-service-modal',
    title: 'Конструктор сервиса Compose',
    subtitle: 'Минимальная форма: name, image, network, volume',
    size: 'md',
    showFooter: true,
    footerJustify: 'end',
    onClose: cleanup
  });

  modal.bodyEl.className = 'p-5 space-y-3 text-xs';
  modal.bodyEl.innerHTML = `
    <div id="dc-svc-name-host"></div>
    <div id="dc-svc-image-host"></div>
    <div id="dc-svc-net-host"></div>
    <div id="dc-svc-vol-host"></div>
  `;

  modal.footerEl.innerHTML = `
    <div class="flex justify-end gap-2 w-full">
      <div id="dc-svc-cancel-host"></div>
      <div id="dc-svc-submit-host"></div>
    </div>
  `;

  const nameCtrl = cs.ui.renderInput(modal.bodyEl.querySelector('#dc-svc-name-host') as HTMLElement, {
    label: 'Имя сервиса (name) *',
    placeholder: 'redis',
  });
  const imageCtrl = cs.ui.renderInput(modal.bodyEl.querySelector('#dc-svc-image-host') as HTMLElement, {
    label: 'Образ (image) *',
    placeholder: 'redis:7-alpine',
  });
  const netCtrl = cs.ui.renderInput(modal.bodyEl.querySelector('#dc-svc-net-host') as HTMLElement, {
    label: 'Сеть (network)',
    placeholder: 'app-net',
  });
  const volCtrl = cs.ui.renderInput(modal.bodyEl.querySelector('#dc-svc-vol-host') as HTMLElement, {
    label: 'Том (volume)',
    placeholder: './data:/data',
  });
  controllers.push(nameCtrl, imageCtrl, netCtrl, volCtrl);

  controllers.push(
    cs.ui.renderButton(modal.footerEl.querySelector('#dc-svc-cancel-host') as HTMLElement, {
      label: 'Отмена',
      variant: 'secondary',
      size: 'sm',
      onClick: () => modal.close()
    }),
    cs.ui.renderButton(modal.footerEl.querySelector('#dc-svc-submit-host') as HTMLElement, {
      label: 'Добавить в YAML',
      variant: 'primary',
      size: 'sm',
      onClick: () => {
        const name = nameCtrl.getValue().trim();
        const image = imageCtrl.getValue().trim();
        const network = netCtrl.getValue().trim();
        const volume = volCtrl.getValue().trim();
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
      }
    })
  );
}

export async function toggleDockerSplitPanel(): Promise<void> {
  const cs = getCS();
  if (!cs) return;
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
  const cs = getCS();
  if (!cs) return;
  const targets = await cs.targets.list(PLUGIN_ID);
  if (!selectedTarget) selectedTarget = targets[0];

  const activeFile = cs?.getActiveFile?.();
  if (!selectedComposePath && activeFile && isComposeFile(activeFile.path || activeFile.name)) {
    selectedComposePath = activeFile.path || activeFile.name;
  }

  try {
    const settings: Record<string, any> = (await cs.getPluginSettings?.(PLUGIN_ID).catch(() => ({}))) || {};
    const patterns = String(
      settings.composeSearchPatterns || '**/docker-compose.yml,**/docker-compose.yaml,**/compose.yml,**/compose.yaml'
    )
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
      const ps = await cs.targets.exec(PLUGIN_ID, selectedTarget!, cmd);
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
    const res = await cs.targets.exec(PLUGIN_ID, selectedTarget, cmd);
    lastCommandLog = `$ ${cmd}\nExit: ${res.exitCode}\n${res.stdout}\n${res.stderr}`.trim();
    await refreshState();
  };

  const paint = () => {
    cleanup();
    container.innerHTML = '';
    const root = document.createElement('div');
    root.className = 'cs-docker-panel flex flex-col h-full w-full text-xs select-none';

    root.innerHTML = `
      <div class="cs-docker-bar p-2.5 space-y-2 shrink-0">
        <div class="flex flex-wrap items-center gap-2">
          <div id="dc-target-host" style="min-width: 170px;"></div>
          <div id="dc-status-badge-host"></div>
          <div id="dc-probe-btn-host" class="ml-auto"></div>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <div id="dc-stack-host" class="flex-1 min-w-0"></div>
          <div id="dc-btn-open-host" class="shrink-0"></div>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <div id="dc-btn-up-host"></div>
          <div id="dc-btn-down-host"></div>
          <div id="dc-btn-restart-host"></div>
          <div id="dc-btn-pull-host"></div>
          <div id="dc-btn-lint-host"></div>
          <div id="dc-btn-add-host" class="ml-auto"></div>
        </div>
      </div>

      <div id="dc-body-scroll-host" class="flex-1 min-h-0"></div>
    `;

    container.appendChild(root);

    const statusBadgeHost = root.querySelector('#dc-status-badge-host') as HTMLElement | null;
    if (statusBadgeHost) {
      const badgeSpec = dockerStatus === null
        ? { text: 'Проверка...', status: 'neutral' as const, dot: 'connecting' as const }
        : dockerStatus.available
          ? { text: 'Docker OK', status: 'success' as const, dot: 'online' as const }
          : { text: 'Docker недоступен', status: 'error' as const, dot: 'error' as const };
      if (dockerStatus?.versionText || dockerStatus?.error) {
        statusBadgeHost.title = dockerStatus?.versionText || dockerStatus?.error || '';
      }
      controllers.push(
        cs.ui.renderStatusBadge(statusBadgeHost, {
          ...badgeSpec,
          size: 'xs',
        })
      );
    }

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
        <div id="dc-containers-list-host"></div>
      </div>
      ${lastCommandLog ? `<div id="dc-cmd-log-host"></div>` : ''}
    `;

    const containersHost = scrollCtrl.contentEl.querySelector('#dc-containers-list-host') as HTMLElement | null;
    if (containersHost) {
      controllers.push(
        cs.ui.renderList(containersHost, {
          variant: 'cards',
          dense: true,
          emptyTitle:
            dockerStatus && !dockerStatus.available
              ? dockerStatus.error || 'Docker недоступен'
              : 'Активных контейнеров не найдено',
          items: containers.map(c => ({
            id: c.name,
            leading: {
              statusDot: {
                status: c.state === 'running' ? 'online' : 'warning',
                title: c.state,
              },
            },
            title: c.name,
            badges: c.image ? [{ text: c.image, variant: 'neutral' as const, size: 'xs' as const }] : undefined,
            subtitle: `${c.status}${c.ports ? ` • ${c.ports}` : ''}`,
            actions: [
              {
                label: '📜 Логи',
                variant: 'secondary' as const,
                size: 'xs' as const,
                onClick: () => {
                  cs.logs?.openStream?.({
                    id: `docker-logs-${c.name}`,
                    title: `Docker: ${c.name}`,
                    source: 'docker',
                    cmd: `docker logs -f --tail 150 ${shellQuote(c.name)}`,
                    hostId: selectedTarget?.mode !== 'local' ? selectedTarget?.hostId : undefined,
                  });
                },
              },
            ],
          })),
        })
      );
    }

    const logHost = scrollCtrl.contentEl.querySelector('#dc-cmd-log-host') as HTMLElement | null;
    if (logHost && lastCommandLog) {
      controllers.push(
        cs.ui.renderCodeBlock(logHost, {
          code: lastCommandLog,
          title: 'Последний вывод Compose',
          language: 'bash',
          copyable: true,
          wrap: true,
          maxHeight: '160px'
        })
      );
    }

    const mountBtn = (selector: string, cfg: any) => {
      const host = root.querySelector(selector) as HTMLElement | null;
      if (host) controllers.push(cs.ui.renderButton(host, cfg));
    };

    mountBtn('#dc-probe-btn-host', {
      label: '↻ Проверить',
      variant: 'secondary',
      size: 'xs',
      onClick: () => refreshState()
    });
    mountBtn('#dc-btn-open-host', {
      label: '📄',
      title: 'Открыть файл в редакторе',
      variant: 'secondary',
      size: 'xs',
      onClick: () => { if (selectedComposePath) cs.openFile?.(selectedComposePath); }
    });
    mountBtn('#dc-btn-up-host', {
      label: '▶ Up -d',
      variant: 'outline',
      size: 'xs',
      className: '!bg-emerald-500/20 !text-emerald-300 !border-emerald-500/30',
      onClick: () => runComposeAction('up -d')
    });
    mountBtn('#dc-btn-down-host', {
      label: '⏹ Down',
      variant: 'danger',
      size: 'xs',
      onClick: () => runComposeAction('down')
    });
    mountBtn('#dc-btn-restart-host', {
      label: '🔄 Restart',
      variant: 'secondary',
      size: 'xs',
      onClick: () => runComposeAction('restart')
    });
    mountBtn('#dc-btn-pull-host', {
      label: '⬇ Pull',
      variant: 'secondary',
      size: 'xs',
      onClick: () => runComposeAction('pull')
    });
    mountBtn('#dc-btn-lint-host', {
      label: '✓ Test Config',
      variant: 'outline',
      size: 'xs',
      className: '!bg-amber-500/20 !text-amber-300 !border-amber-500/30',
      onClick: () => runComposeValidation(true)
    });
    mountBtn('#dc-btn-add-host', {
      label: '+ Сервис',
      variant: 'primary',
      size: 'xs',
      onClick: () => openMinimalServiceModal()
    });
  };

  paint();
  refreshState();
}
