import { DockerAvailability, ExecOutput, ExecTarget } from './types';

export async function listExecTargets(pluginId: string): Promise<ExecTarget[]> {
  const targets: ExecTarget[] = [{ mode: 'local', label: 'Локальный хост (Workspace)' }];
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  if (!cs) return targets;

  try {
    const fleet = cs.services?.getOptional ? await cs.services.getOptional('fleet-manager', pluginId) : null;
    if (fleet && typeof fleet.getServers === 'function') {
      for (const srv of fleet.getServers() || []) {
        if (srv.id === 'localhost') continue;
        if (srv.connection?.agent?.enabled && srv.connection.agent.url) {
          targets.push({ mode: 'agent', hostId: srv.id, agentUrl: srv.connection.agent.url, label: `⚡ Agent: ${srv.name || srv.id}` });
        } else if (srv.connection?.ssh?.enabled) {
          targets.push({ mode: 'ssh', hostId: srv.id, label: `🔑 SSH: ${srv.name || srv.id}` });
        }
      }
    }
  } catch (_) {}

  try {
    for (const h of cs.ssh?.list ? cs.ssh.list() : []) {
      if (!targets.some(t => t.hostId === h.id)) {
        targets.push({ mode: 'ssh', hostId: h.id, label: `🔑 SSH: ${h.name || h.host}` });
      }
    }
  } catch (_) {}

  return targets;
}

export async function executeOnTarget(pluginId: string, target: ExecTarget, shellCmd: string): Promise<ExecOutput> {
  const cs = (typeof window !== 'undefined' ? (window as any).ConfigStudio : undefined) || (globalThis as any).ConfigStudio;
  if (!cs) return { exitCode: 1, stdout: '', stderr: 'ConfigStudio API недоступен' };

  if (target.mode === 'local') {
    const res = await cs.exec({ pluginId, command: 'sh', args: ['-c', shellCmd] });
    return { exitCode: res.exitCode ?? 0, stdout: res.stdout || '', stderr: res.stderr || '', error: res.error };
  }

  if (target.mode === 'agent' && target.agentUrl) {
    const res = await fetch('/api/remote-proxy/api/plugins/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ConfigStudio-Web': '1', 'X-Remote-Target': target.agentUrl },
      body: JSON.stringify({ pluginId, command: 'sh', args: ['-c', shellCmd], confirmed: true })
    });
    const data = await res.json();
    return { exitCode: data.exitCode ?? (res.ok ? 0 : 1), stdout: data.stdout || '', stderr: data.stderr || data.error || '', error: data.error };
  }

  const res = await fetch('/api/ssh/exec', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ConfigStudio-Web': '1' },
    body: JSON.stringify({ hostId: target.hostId, cmd: shellCmd, timeoutSec: 30 })
  });
  const data = await res.json();
  return { exitCode: data.exitCode ?? (res.ok ? 0 : 1), stdout: data.stdout || '', stderr: data.stderr || data.error || '', error: data.error };
}

export async function checkDockerAvailability(pluginId: string, target: ExecTarget): Promise<DockerAvailability> {
  try {
    const res = await executeOnTarget(pluginId, target, 'command -v docker >/dev/null 2>&1 && docker --version && docker compose version');
    if (res.exitCode !== 0) {
      return {
        available: false,
        composeAvailable: false,
        versionText: '',
        error: res.stderr || res.error || 'Docker CLI или plugin compose не найден на машине'
      };
    }
    const lines = res.stdout.trim().split('\n').filter(Boolean);
    return {
      available: true,
      composeAvailable: lines.length >= 2 || /compose/i.test(res.stdout),
      versionText: lines.join(' • ')
    };
  } catch (err: any) {
    return { available: false, composeAvailable: false, versionText: '', error: err.message || String(err) };
  }
}
