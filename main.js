"use strict";
var ConfigStudioCustomPlugin = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/index.ts
  var index_exports = {};
  __export(index_exports, {
    initializePlugin: () => initializePlugin
  });

  // src/compose.ts
  function isComposeFile(pathOrName) {
    if (!pathOrName) return false;
    const base = pathOrName.split(/[\\/]/).pop()?.toLowerCase() || "";
    return base === "docker-compose.yml" || base === "docker-compose.yaml" || base === "compose.yml" || base === "compose.yaml";
  }
  function isDockerRelatedFile(pathOrName) {
    if (!pathOrName) return false;
    const base = pathOrName.split(/[\\/]/).pop()?.toLowerCase() || "";
    return isComposeFile(pathOrName) || base === "dockerfile" || base.startsWith("dockerfile.");
  }
  function parseComposeOutline(content) {
    const lines = content.split("\n");
    const root = [];
    let idCounter = 0;
    let currentSection = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const topMatch = line.match(/^(services|networks|volumes|secrets|configs):\s*$/);
      if (topMatch) {
        const icon = topMatch[1] === "services" ? "\u{1F433}" : topMatch[1] === "volumes" ? "\u{1F4BE}" : topMatch[1] === "networks" ? "\u{1F310}" : "\u2699\uFE0F";
        currentSection = {
          id: `dc_${idCounter++}`,
          label: `${icon} ${topMatch[1]}`,
          type: "section",
          line: lineNum,
          children: []
        };
        root.push(currentSection);
        continue;
      }
      const childMatch = line.match(/^  ([a-zA-Z0-9_.-]+):\s*(?:#.*)?$/);
      if (childMatch && currentSection) {
        currentSection.children.push({
          id: `dc_${idCounter++}`,
          label: childMatch[1],
          type: "object",
          line: lineNum
        });
      }
    }
    return root;
  }
  function lintComposeOffline(content) {
    const warnings = [];
    const lines = content.split("\n");
    let hasServices = false;
    const seenServices = /* @__PURE__ */ new Set();
    let inServices = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;
      if (line.includes("	")) {
        warnings.push({
          line: lineNum,
          column: line.indexOf("	") + 1,
          message: "YAML \u0437\u0430\u043F\u0440\u0435\u0449\u0430\u0435\u0442 \u0442\u0430\u0431\u0443\u043B\u044F\u0446\u0438\u044E \u2014 \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 \u043F\u0440\u043E\u0431\u0435\u043B\u044B (\u0438\u043D\u0430\u0447\u0435 \u0444\u0430\u0439\u043B \u043D\u0435 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0441\u044F)"
        });
      }
      if (/^services:\s*$/.test(line)) {
        hasServices = true;
        inServices = true;
        continue;
      }
      if (/^[a-zA-Z0-9_-]+:\s*/.test(line)) {
        inServices = false;
      }
      if (inServices) {
        const svcMatch = line.match(/^  ([a-zA-Z0-9_.-]+):\s*$/);
        if (svcMatch) {
          if (seenServices.has(svcMatch[1])) {
            warnings.push({
              line: lineNum,
              column: 3,
              message: `\u0414\u0443\u0431\u043B\u0438\u0440\u0443\u044E\u0449\u0435\u0435\u0441\u044F \u0438\u043C\u044F \u0441\u0435\u0440\u0432\u0438\u0441\u0430 "${svcMatch[1]}"`
            });
          }
          seenServices.add(svcMatch[1]);
        }
      }
    }
    if (!hasServices && content.trim().length > 0) {
      warnings.push({ line: 1, column: 1, message: "\u0412 Compose-\u0444\u0430\u0439\u043B\u0435 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430 \u043A\u043E\u0440\u043D\u0435\u0432\u0430\u044F \u0441\u0435\u043A\u0446\u0438\u044F services:" });
    }
    return warnings;
  }
  function parseDockerComposeErrors(stderr) {
    if (!stderr || !stderr.trim()) return [];
    const warnings = [];
    const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const msg of lines) {
      const lineMatch = msg.match(/\bline\s+(\d+)\b/i) || msg.match(/:(\d+):/);
      const lineNum = lineMatch ? Math.max(1, Number(lineMatch[1])) : 1;
      warnings.push({
        line: lineNum,
        column: 1,
        message: `docker compose config: ${msg}`
      });
    }
    return warnings;
  }
  function appendMinimalService(yamlContent, input) {
    const safeName = input.name.trim().replace(/[^a-zA-Z0-9_.-]/g, "-");
    const lines = [
      `  ${safeName}:`,
      `    image: ${input.image.trim()}`,
      `    restart: unless-stopped`
    ];
    if (input.network && input.network.trim()) {
      lines.push(`    networks:`, `      - ${input.network.trim()}`);
    }
    if (input.volume && input.volume.trim()) {
      lines.push(`    volumes:`, `      - ${input.volume.trim()}`);
    }
    const serviceBlock = lines.join("\n") + "\n";
    let result = yamlContent;
    if (/^services:\s*$/m.test(result)) {
      result = result.replace(/^(services:\s*\n)/m, `$1${serviceBlock}`);
    } else {
      result = `services:
${serviceBlock}
${result}`;
    }
    if (input.network && input.network.trim() && !new RegExp(`^networks:\\s*$`, "m").test(result)) {
      result = result.trimEnd() + `

networks:
  ${input.network.trim()}:
    driver: bridge
`;
    }
    return result;
  }
  function parseDockerPsJsonLines(stdout) {
    const list = [];
    for (const raw of stdout.split("\n")) {
      const trimmed = raw.trim();
      if (!trimmed || !trimmed.startsWith("{")) continue;
      try {
        const obj = JSON.parse(trimmed);
        list.push({
          id: obj.ID || obj.Id || "",
          name: obj.Names || obj.Name || obj.Service || "container",
          image: obj.Image || "",
          state: (obj.State || "").toLowerCase(),
          status: obj.Status || obj.State || "",
          ports: obj.Ports || obj.Publishers || ""
        });
      } catch (_) {
      }
    }
    return list;
  }

  // src/exec.ts
  async function listExecTargets(pluginId) {
    const targets = [{ mode: "local", label: "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0445\u043E\u0441\u0442 (Workspace)" }];
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    if (!cs) return targets;
    try {
      const fleet = cs.services?.getOptional ? await cs.services.getOptional("fleet-manager", pluginId) : null;
      if (fleet && typeof fleet.getServers === "function") {
        for (const srv of fleet.getServers() || []) {
          if (srv.id === "localhost") continue;
          if (srv.connection?.agent?.enabled && srv.connection.agent.url) {
            targets.push({ mode: "agent", hostId: srv.id, agentUrl: srv.connection.agent.url, label: `\u26A1 Agent: ${srv.name || srv.id}` });
          } else if (srv.connection?.ssh?.enabled) {
            targets.push({ mode: "ssh", hostId: srv.id, label: `\u{1F511} SSH: ${srv.name || srv.id}` });
          }
        }
      }
    } catch (_) {
    }
    try {
      for (const h of cs.ssh?.list ? cs.ssh.list() : []) {
        if (!targets.some((t) => t.hostId === h.id)) {
          targets.push({ mode: "ssh", hostId: h.id, label: `\u{1F511} SSH: ${h.name || h.host}` });
        }
      }
    } catch (_) {
    }
    return targets;
  }
  async function executeOnTarget(pluginId, target, shellCmd) {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    if (!cs) return { exitCode: 1, stdout: "", stderr: "ConfigStudio API \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D" };
    if (target.mode === "local") {
      const res2 = await cs.exec({ pluginId, command: "sh", args: ["-c", shellCmd] });
      return { exitCode: res2.exitCode ?? 0, stdout: res2.stdout || "", stderr: res2.stderr || "", error: res2.error };
    }
    if (target.mode === "agent" && target.agentUrl) {
      const res2 = await fetch("/api/remote-proxy/api/plugins/exec", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ConfigStudio-Web": "1", "X-Remote-Target": target.agentUrl },
        body: JSON.stringify({ pluginId, command: "sh", args: ["-c", shellCmd], confirmed: true })
      });
      const data2 = await res2.json();
      return { exitCode: data2.exitCode ?? (res2.ok ? 0 : 1), stdout: data2.stdout || "", stderr: data2.stderr || data2.error || "", error: data2.error };
    }
    const res = await fetch("/api/ssh/exec", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ConfigStudio-Web": "1" },
      body: JSON.stringify({ hostId: target.hostId, cmd: shellCmd, timeoutSec: 30 })
    });
    const data = await res.json();
    return { exitCode: data.exitCode ?? (res.ok ? 0 : 1), stdout: data.stdout || "", stderr: data.stderr || data.error || "", error: data.error };
  }
  async function checkDockerAvailability(pluginId, target) {
    try {
      const res = await executeOnTarget(pluginId, target, "command -v docker >/dev/null 2>&1 && docker --version && docker compose version");
      if (res.exitCode !== 0) {
        return {
          available: false,
          composeAvailable: false,
          versionText: "",
          error: res.stderr || res.error || "Docker CLI \u0438\u043B\u0438 plugin compose \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u043D\u0430 \u043C\u0430\u0448\u0438\u043D\u0435"
        };
      }
      const lines = res.stdout.trim().split("\n").filter(Boolean);
      return {
        available: true,
        composeAvailable: lines.length >= 2 || /compose/i.test(res.stdout),
        versionText: lines.join(" \u2022 ")
      };
    } catch (err) {
      return { available: false, composeAvailable: false, versionText: "", error: err.message || String(err) };
    }
  }

  // src/ui/dockerPanel.ts
  var PLUGIN_ID = "docker";
  var panelOpen = false;
  var selectedTarget = null;
  var dockerStatus = null;
  var containers = [];
  var discoveredStacks = [];
  var selectedComposePath = "";
  var lastCommandLog = "";
  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function shellQuote(val) {
    return `'${val.replace(/'/g, "'\\''")}'`;
  }
  function encodeUtf8Base64(text) {
    if (typeof btoa !== "function" || typeof TextEncoder === "undefined") return "";
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function getShellEscapedDir(composePath) {
    const parts = composePath.replace(/\\/g, "/").split("/");
    parts.pop();
    return parts.join("/") || ".";
  }
  async function runComposeValidation(showToast = false) {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    const editor = cs?.getEditor?.();
    const monaco = cs?.getMonaco?.();
    const model = editor?.getModel?.();
    const file = cs?.getActiveFile?.();
    if (!editor || !monaco || !model || !file || !isComposeFile(file.path || file.name)) return [];
    const content = model.getValue();
    const offlineWarnings = lintComposeOffline(content);
    const targets = await listExecTargets(PLUGIN_ID);
    const target = selectedTarget || targets[0];
    let cliWarnings = [];
    try {
      const avail = await checkDockerAvailability(PLUGIN_ID, target);
      dockerStatus = avail;
      if (avail.available && avail.composeAvailable) {
        const b64 = encodeUtf8Base64(content);
        const cmd = b64 ? `printf '%s' ${shellQuote(b64)} | base64 -d | docker compose -f - config --quiet` : `docker compose -f ${shellQuote(file.path || file.name)} config --quiet`;
        const res = await executeOnTarget(PLUGIN_ID, target, cmd);
        if (res.exitCode !== 0) {
          cliWarnings = parseDockerComposeErrors(res.stderr || res.stdout || res.error || "");
        }
      } else if (showToast) {
        cs.showNotification?.(`Docker \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043D\u0430 ${target.label}: \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0430 \u0442\u043E\u043B\u044C\u043A\u043E \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u0430\u044F YAML-\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430`, "warning");
      }
    } catch (_) {
    }
    const allWarnings = [...offlineWarnings, ...cliWarnings];
    const markers = allWarnings.map((w) => ({
      startLineNumber: w.line,
      startColumn: w.column,
      endLineNumber: w.line,
      endColumn: 200,
      message: w.message,
      severity: monaco.MarkerSeverity ? monaco.MarkerSeverity.Warning : 4
    }));
    monaco.editor.setModelMarkers(model, "docker-compose-validator", markers);
    if (showToast) {
      if (allWarnings.length > 0) {
        cs.showNotification?.(`\u041E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D\u044B \u043F\u0440\u0435\u0434\u0443\u043F\u0440\u0435\u0436\u0434\u0435\u043D\u0438\u044F Compose (${allWarnings.length}) \u2014 \u0444\u0430\u0439\u043B \u043C\u043E\u0436\u0435\u0442 \u043D\u0435 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C\u0441\u044F`, "warning");
      } else {
        cs.showNotification?.("docker compose config: \u043A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430", "success");
      }
    }
    return allWarnings;
  }
  function openMinimalServiceModal(onUpdated) {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    const modal = cs.ui.renderModal({
      id: "cs-docker-service-modal",
      title: "\u041A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0442\u043E\u0440 \u0441\u0435\u0440\u0432\u0438\u0441\u0430 Compose",
      subtitle: "\u041C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0444\u043E\u0440\u043C\u0430: name, image, network, volume",
      size: "md",
      showFooter: true,
      footerJustify: "end"
    });
    modal.bodyEl.className = "p-5 space-y-3 text-xs";
    modal.bodyEl.innerHTML = `
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">\u0418\u043C\u044F \u0441\u0435\u0440\u0432\u0438\u0441\u0430 (name) *</label>
      <input id="dc-svc-name" type="text" placeholder="redis" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">\u041E\u0431\u0440\u0430\u0437 (image) *</label>
      <input id="dc-svc-image" type="text" placeholder="redis:7-alpine" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">\u0421\u0435\u0442\u044C (network)</label>
      <input id="dc-svc-net" type="text" placeholder="app-net" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
    <div>
      <label class="block text-[11px] text-[var(--text-muted)] mb-1">\u0422\u043E\u043C (volume)</label>
      <input id="dc-svc-vol" type="text" placeholder="./data:/data" class="w-full px-3 py-1.5 rounded-lg bg-base border border-base-border text-[var(--text-primary)] outline-none" />
    </div>
  `;
    modal.footerEl.innerHTML = `
    <div class="flex justify-end gap-2 w-full">
      <button id="dc-svc-cancel" class="px-3 py-1.5 rounded-lg bg-base-surface border border-base-border text-[var(--text-primary)] text-xs cursor-pointer">\u041E\u0442\u043C\u0435\u043D\u0430</button>
      <button id="dc-svc-submit" class="px-4 py-1.5 rounded-lg bg-accent text-slate-950 font-bold text-xs cursor-pointer">\u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u0432 YAML</button>
    </div>
  `;
    modal.footerEl.querySelector("#dc-svc-cancel")?.addEventListener("click", () => modal.close());
    modal.footerEl.querySelector("#dc-svc-submit")?.addEventListener("click", () => {
      const name = modal.bodyEl.querySelector("#dc-svc-name").value.trim();
      const image = modal.bodyEl.querySelector("#dc-svc-image").value.trim();
      const network = modal.bodyEl.querySelector("#dc-svc-net").value.trim();
      const volume = modal.bodyEl.querySelector("#dc-svc-vol").value.trim();
      if (!name || !image) {
        cs.showNotification?.("\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u0438\u043C\u044F \u0441\u0435\u0440\u0432\u0438\u0441\u0430 \u0438 image", "error");
        return;
      }
      const editor = cs.getEditor?.();
      const current = editor?.getValue?.() ?? cs.getActiveContent?.() ?? "";
      const updated = appendMinimalService(current, { name, image, network, volume });
      if (editor?.setValue) editor.setValue(updated);
      else cs.setActiveContent?.(updated);
      cs.showNotification?.(`\u0421\u0435\u0440\u0432\u0438\u0441 \xAB${name}\xBB \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D \u0432 Compose`, "success");
      modal.close();
      onUpdated?.();
    });
  }
  async function toggleDockerSplitPanel() {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    panelOpen = !panelOpen;
    cs.toggleSplitPanel({
      id: "docker-compose-split-panel",
      pluginId: PLUGIN_ID,
      title: "Docker & Compose Studio",
      icon: "box",
      open: panelOpen,
      render: (container) => renderDockerPanel(container)
    });
  }
  async function renderDockerPanel(container) {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    const targets = await listExecTargets(PLUGIN_ID);
    if (!selectedTarget) selectedTarget = targets[0];
    const activeFile = cs?.getActiveFile?.();
    if (!selectedComposePath && activeFile && isComposeFile(activeFile.path || activeFile.name)) {
      selectedComposePath = activeFile.path || activeFile.name;
    }
    try {
      const settings = await cs.getPluginSettings?.(PLUGIN_ID).catch(() => ({})) || {};
      const patterns = (settings.composeSearchPatterns || "**/docker-compose.yml,**/docker-compose.yaml,**/compose.yml,**/compose.yaml").split(",").map((s) => s.trim()).filter(Boolean);
      const res = await cs.fs?.batchRead?.({ patterns, maxFiles: 50 });
      discoveredStacks = Object.keys(res?.files || {});
      if (!selectedComposePath && discoveredStacks.length > 0) {
        selectedComposePath = discoveredStacks[0];
      }
    } catch (_) {
    }
    const controllers = [];
    const cleanup = () => {
      while (controllers.length > 0) controllers.pop()?.destroy?.();
    };
    const refreshState = async () => {
      dockerStatus = await checkDockerAvailability(PLUGIN_ID, selectedTarget);
      if (dockerStatus.available) {
        const fileFlag = selectedComposePath ? `-f ${shellQuote(selectedComposePath)}` : "";
        const cmd = selectedComposePath ? `docker compose ${fileFlag} ps --format json 2>/dev/null || docker ps --format '{{json .}}'` : `docker ps --format '{{json .}}'`;
        const ps = await executeOnTarget(PLUGIN_ID, selectedTarget, cmd);
        containers = parseDockerPsJsonLines(ps.stdout);
      } else {
        containers = [];
      }
      paint();
    };
    const runComposeAction = async (subCmd) => {
      if (!selectedTarget) return;
      if (!dockerStatus?.available) {
        await refreshState();
        if (!dockerStatus?.available) {
          cs.showNotification?.("Docker \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043D\u0430 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0439 \u043C\u0430\u0448\u0438\u043D\u0435", "error");
          return;
        }
      }
      const targetFile = selectedComposePath || activeFile?.path || activeFile?.name || "docker-compose.yml";
      const dir = getShellEscapedDir(targetFile);
      const baseName = targetFile.split(/[\\/]/).pop() || "docker-compose.yml";
      const cmd = `cd ${shellQuote(dir)} && docker compose -f ${shellQuote(baseName)} ${subCmd}`;
      lastCommandLog = `$ ${cmd}
\u0412\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F...`;
      paint();
      const res = await executeOnTarget(PLUGIN_ID, selectedTarget, cmd);
      lastCommandLog = `$ ${cmd}
Exit: ${res.exitCode}
${res.stdout}
${res.stderr}`.trim();
      await refreshState();
    };
    const paint = () => {
      cleanup();
      container.innerHTML = "";
      const root = document.createElement("div");
      root.className = "cs-docker-panel flex flex-col h-full w-full text-xs select-none";
      const availBadge = dockerStatus === null ? '<span class="px-2 py-0.5 rounded bg-base-surface text-[var(--text-muted)]">\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430...</span>' : dockerStatus.available ? `<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-semibold" title="${escapeHtml(dockerStatus.versionText)}">\u25CF Docker OK</span>` : `<span class="px-2 py-0.5 rounded bg-red-500/20 text-red-400 font-semibold" title="${escapeHtml(dockerStatus.error || "")}">\u2715 Docker \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D</span>`;
      root.innerHTML = `
      <div class="cs-docker-bar p-2.5 space-y-2 shrink-0">
        <div class="flex flex-wrap items-center gap-2">
          <div id="dc-target-host" style="min-width: 170px;"></div>
          ${availBadge}
          <button id="dc-probe-btn" class="px-2 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer ml-auto">\u21BB \u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C</button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <div id="dc-stack-host" class="flex-1 min-w-0"></div>
          <button id="dc-btn-open" class="px-2 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer shrink-0" title="\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0444\u0430\u0439\u043B \u0432 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0435">\u{1F4C4}</button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <button id="dc-btn-up" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold cursor-pointer">\u25B6 Up -d</button>
          <button id="dc-btn-down" class="px-2.5 py-1 rounded bg-red-500/20 text-red-300 border border-red-500/30 font-semibold cursor-pointer">\u23F9 Down</button>
          <button id="dc-btn-restart" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer">\u{1F504} Restart</button>
          <button id="dc-btn-pull" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border cursor-pointer">\u2B07 Pull</button>
          <button id="dc-btn-lint" class="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 cursor-pointer">\u2713 Test Config</button>
          <button id="dc-btn-add" class="px-2.5 py-1 rounded bg-accent text-slate-950 font-bold cursor-pointer ml-auto">+ \u0421\u0435\u0440\u0432\u0438\u0441</button>
        </div>
      </div>

      <div id="dc-body-scroll-host" class="flex-1 min-h-0"></div>
    `;
      container.appendChild(root);
      controllers.push(
        cs.ui.renderDropdown(root.querySelector("#dc-target-host"), {
          size: "sm",
          value: String(Math.max(0, targets.indexOf(selectedTarget))),
          options: targets.map((t, i) => ({
            value: String(i),
            label: t.label,
            badge: t.mode.toUpperCase(),
            badgeColor: t.mode === "local" ? "blue" : t.mode === "ssh" ? "purple" : "green"
          })),
          onChange: (val) => {
            selectedTarget = targets[Number(val)] || targets[0];
            refreshState();
          }
        })
      );
      const stackOptions = discoveredStacks.length > 0 ? discoveredStacks.map((p) => ({ value: p, label: p })) : [{ value: selectedComposePath || "docker-compose.yml", label: selectedComposePath || "\u0422\u0435\u043A\u0443\u0449\u0438\u0439 Compose" }];
      controllers.push(
        cs.ui.renderDropdown(root.querySelector("#dc-stack-host"), {
          size: "sm",
          searchable: stackOptions.length > 5,
          value: selectedComposePath || stackOptions[0]?.value,
          options: stackOptions,
          onChange: (val) => {
            selectedComposePath = val;
            refreshState();
          }
        })
      );
      const scrollCtrl = cs.ui.renderScrollArea(root.querySelector("#dc-body-scroll-host"), {
        orientation: "vertical",
        className: "h-full p-3"
      });
      controllers.push(scrollCtrl);
      scrollCtrl.contentEl.className = "space-y-3";
      scrollCtrl.contentEl.innerHTML = `
      <div>
        <div class="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">\u041A\u043E\u043D\u0442\u0435\u0439\u043D\u0435\u0440\u044B (${containers.length})</div>
        ${containers.length === 0 ? `
          <div class="p-3 rounded-xl border border-base-border bg-base text-[var(--text-muted)] text-center">
            ${dockerStatus && !dockerStatus.available ? escapeHtml(dockerStatus.error || "Docker \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D") : "\u0410\u043A\u0442\u0438\u0432\u043D\u044B\u0445 \u043A\u043E\u043D\u0442\u0435\u0439\u043D\u0435\u0440\u043E\u0432 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E"}
          </div>
        ` : `
          <div class="space-y-1.5">
            ${containers.map((c) => `
              <div class="cs-docker-card p-2.5 rounded-xl flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-bold text-[var(--text-primary)] truncate">${escapeHtml(c.name)} <span class="font-normal text-[10px] text-[var(--text-muted)]">(${escapeHtml(c.image)})</span></div>
                  <div class="text-[11px] font-mono ${c.state === "running" ? "text-emerald-400" : "text-amber-400"} truncate">${escapeHtml(c.status)} ${c.ports ? "\u2022 " + escapeHtml(c.ports) : ""}</div>
                </div>
                <button data-logs="${escapeHtml(c.name)}" class="px-2.5 py-1 rounded bg-base-surface hover:bg-base-surface-hover border border-base-border shrink-0 cursor-pointer">\u{1F4DC} \u041B\u043E\u0433\u0438</button>
              </div>
            `).join("")}
          </div>
        `}
      </div>
      ${lastCommandLog ? `
        <div>
          <div class="text-[11px] font-semibold text-[var(--text-muted)] mb-1">\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u0432\u044B\u0432\u043E\u0434 Compose</div>
          <div id="dc-cmd-log-host"></div>
        </div>
      ` : ""}
    `;
      const logHost = scrollCtrl.contentEl.querySelector("#dc-cmd-log-host");
      if (logHost && lastCommandLog) {
        const logScroll = cs.ui.renderScrollArea(logHost, {
          orientation: "both",
          maxHeight: "160px",
          className: "rounded-xl bg-black/50 border border-base-border"
        });
        controllers.push(logScroll);
        logScroll.contentEl.innerHTML = `<pre class="p-2.5 font-mono text-[11px] whitespace-pre-wrap">${escapeHtml(lastCommandLog)}</pre>`;
      }
      root.querySelector("#dc-btn-open")?.addEventListener("click", () => {
        if (selectedComposePath) cs.openFile?.(selectedComposePath);
      });
      root.querySelector("#dc-probe-btn")?.addEventListener("click", () => refreshState());
      root.querySelector("#dc-btn-up")?.addEventListener("click", () => runComposeAction("up -d"));
      root.querySelector("#dc-btn-down")?.addEventListener("click", () => runComposeAction("down"));
      root.querySelector("#dc-btn-restart")?.addEventListener("click", () => runComposeAction("restart"));
      root.querySelector("#dc-btn-pull")?.addEventListener("click", () => runComposeAction("pull"));
      root.querySelector("#dc-btn-lint")?.addEventListener("click", () => runComposeValidation(true));
      root.querySelector("#dc-btn-add")?.addEventListener("click", () => openMinimalServiceModal());
      scrollCtrl.contentEl.querySelectorAll("[data-logs]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const name = btn.getAttribute("data-logs") || "";
          cs.logs?.openStream?.({
            id: `docker-logs-${name}`,
            title: `Docker: ${name}`,
            source: "docker",
            cmd: `docker logs -f --tail 150 ${shellQuote(name)}`,
            hostId: selectedTarget?.mode !== "local" ? selectedTarget?.hostId : void 0
          });
        });
      });
    };
    paint();
    refreshState();
  }

  // src/index.ts
  var PLUGIN_ID2 = "docker";
  function initializePlugin(manifest) {
    const cs = (typeof window !== "undefined" ? window.ConfigStudio : void 0) || globalThis.ConfigStudio;
    if (!cs) {
      console.warn("[Docker Studio] ConfigStudio API not found.");
      return;
    }
    if (typeof cs.registerOutlineProvider === "function") {
      cs.registerOutlineProvider({
        language: "yaml",
        parse: (content, filename) => isComposeFile(filename) ? parseComposeOutline(content) : []
      });
    }
    cs.registerToolbarButton?.({
      id: `${manifest?.id || PLUGIN_ID2}-action`,
      pluginId: manifest?.id || PLUGIN_ID2,
      label: "Docker Compose",
      title: "Docker & Compose Studio \u2014 Split-\u043F\u0430\u043D\u0435\u043B\u044C \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Compose",
      icon: "box",
      options: [
        { id: "panel", label: "\u041E\u0442\u043A\u0440\u044B\u0442\u044C Docker Split Panel", isDefault: true, onClick: () => toggleDockerSplitPanel() },
        { id: "validate", label: "\u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C docker compose config (Warning)", onClick: () => runComposeValidation(true) },
        { id: "add-service", label: "\u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u0441\u0435\u0440\u0432\u0438\u0441 (name/image/net/vol)", onClick: () => openMinimalServiceModal() }
      ],
      onClick: () => toggleDockerSplitPanel()
    });
    cs.registerContextMenu?.({
      id: "docker-open-panel-ctx",
      pluginId: PLUGIN_ID2,
      label: "\u{1F433} \u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0432 Docker & Compose Studio",
      group: "tools",
      fileMatches: [".yml", ".yaml", "Dockerfile"],
      onClick: () => toggleDockerSplitPanel()
    });
    cs.registerContextMenu?.({
      id: "docker-validate-ctx",
      pluginId: PLUGIN_ID2,
      label: "\u2713 \u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C docker compose config",
      group: "tools",
      fileMatches: [".yml", ".yaml"],
      onClick: () => runComposeValidation(true)
    });
    cs.onFileSave?.((file) => {
      if (isDockerRelatedFile(file?.path || file?.name)) {
        runComposeValidation(false);
      }
    });
    cs.onFileOpen?.((file) => {
      if (isComposeFile(file?.path || file?.name)) {
        setTimeout(() => runComposeValidation(false), 180);
      }
    });
    console.log("[Docker & Compose Studio v1.0.0] Loaded.");
  }
  if (typeof window !== "undefined") {
    initializePlugin();
  }
  return __toCommonJS(index_exports);
})();
