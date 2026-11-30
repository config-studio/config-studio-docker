import { ComposeWarning, ContainerInfo, MinimalServiceInput } from './types';

export interface ComposeOutlineNode {
  id: string;
  label: string;
  type: string;
  line: number;
  children?: ComposeOutlineNode[];
}

export function isComposeFile(pathOrName?: string): boolean {
  if (!pathOrName) return false;
  const base = pathOrName.split(/[\\/]/).pop()?.toLowerCase() || '';
  return base === 'docker-compose.yml' || base === 'docker-compose.yaml' || base === 'compose.yml' || base === 'compose.yaml';
}

export function isDockerRelatedFile(pathOrName?: string): boolean {
  if (!pathOrName) return false;
  const base = pathOrName.split(/[\\/]/).pop()?.toLowerCase() || '';
  return isComposeFile(pathOrName) || base === 'dockerfile' || base.startsWith('dockerfile.');
}

export function parseComposeOutline(content: string): ComposeOutlineNode[] {
  const lines = content.split('\n');
  const root: ComposeOutlineNode[] = [];
  let idCounter = 0;
  let currentSection: ComposeOutlineNode | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const topMatch = line.match(/^(services|networks|volumes|secrets|configs):\s*$/);
    if (topMatch) {
      const icon = topMatch[1] === 'services' ? '🐳' : topMatch[1] === 'volumes' ? '💾' : topMatch[1] === 'networks' ? '🌐' : '⚙️';
      currentSection = {
        id: `dc_${idCounter++}`,
        label: `${icon} ${topMatch[1]}`,
        type: 'section',
        line: lineNum,
        children: []
      };
      root.push(currentSection);
      continue;
    }

    const childMatch = line.match(/^  ([a-zA-Z0-9_.-]+):\s*(?:#.*)?$/);
    if (childMatch && currentSection) {
      currentSection.children!.push({
        id: `dc_${idCounter++}`,
        label: childMatch[1],
        type: 'object',
        line: lineNum
      });
    }
  }
  return root;
}

/**
 * Offline structural checks for docker-compose.yml (fast pre-check even before remote CLI call)
 */
export function lintComposeOffline(content: string): ComposeWarning[] {
  const warnings: ComposeWarning[] = [];
  const lines = content.split('\n');
  let hasServices = false;
  const seenServices = new Set<string>();
  let inServices = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    if (line.includes('\t')) {
      warnings.push({
        line: lineNum,
        column: line.indexOf('\t') + 1,
        message: 'YAML запрещает табуляцию — используйте пробелы (иначе файл не запустится)'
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
            message: `Дублирующееся имя сервиса "${svcMatch[1]}"`
          });
        }
        seenServices.add(svcMatch[1]);
      }
    }
  }

  if (!hasServices && content.trim().length > 0) {
    warnings.push({ line: 1, column: 1, message: 'В Compose-файле не найдена корневая секция services:' });
  }
  return warnings;
}

/**
 * Parses `docker compose config` error output into line-based Monaco Warnings
 */
export function parseDockerComposeErrors(stderr: string): ComposeWarning[] {
  if (!stderr || !stderr.trim()) return [];
  const warnings: ComposeWarning[] = [];
  const lines = stderr.split('\n').map(l => l.trim()).filter(Boolean);

  for (const msg of lines) {
    // Typical formats: "yaml: line 14: mapping values..." or "(line 12)" or "services.app.ports: ..."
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

/**
 * Inserts minimal service definition (name, image, network, volume) cleanly into Compose YAML
 */
export function appendMinimalService(yamlContent: string, input: MinimalServiceInput): string {
  const safeName = input.name.trim().replace(/[^a-zA-Z0-9_.-]/g, '-');
  const lines: string[] = [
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

  const serviceBlock = lines.join('\n') + '\n';
  let result = yamlContent;

  if (/^services:\s*$/m.test(result)) {
    result = result.replace(/^(services:\s*\n)/m, `$1${serviceBlock}`);
  } else {
    result = `services:\n${serviceBlock}\n${result}`;
  }

  if (input.network && input.network.trim() && !new RegExp(`^networks:\\s*$`, 'm').test(result)) {
    result = result.trimEnd() + `\n\nnetworks:\n  ${input.network.trim()}:\n    driver: bridge\n`;
  }
  return result;
}

export function parseDockerPsJsonLines(stdout: string): ContainerInfo[] {
  const list: ContainerInfo[] = [];
  for (const raw of stdout.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed || !trimmed.startsWith('{')) continue;
    try {
      const obj = JSON.parse(trimmed);
      list.push({
        id: obj.ID || obj.Id || '',
        name: obj.Names || obj.Name || obj.Service || 'container',
        image: obj.Image || '',
        state: (obj.State || '').toLowerCase(),
        status: obj.Status || obj.State || '',
        ports: obj.Ports || obj.Publishers || ''
      });
    } catch (_) {}
  }
  return list;
}
