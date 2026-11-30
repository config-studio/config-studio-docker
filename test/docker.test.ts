import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendMinimalService,
  isComposeFile,
  lintComposeOffline,
  parseComposeOutline,
  parseDockerComposeErrors,
  parseDockerPsJsonLines
} from '../src/compose';

test('Docker: detects compose files correctly', () => {
  assert.equal(isComposeFile('docker-compose.yml'), true);
  assert.equal(isComposeFile('../../docker/traefik/compose.yaml'), true);
  assert.equal(isComposeFile('glance.yml'), false);
});

test('Docker: parses Compose outline sections and services', () => {
  const yml = `services:\n  web:\n    image: nginx:alpine\n  db:\n    image: postgres:16\nvolumes:\n  pgdata:\n`;
  const outline = parseComposeOutline(yml);
  assert.equal(outline.length, 2);
  assert.equal(outline[0].children?.length, 2);
});

test('Docker: offline linter detects tabs, missing services, and duplicates', () => {
  const bad = `services:\n\tbad: true\n  app:\n    image: alpine\n  app:\n    image: alpine\n`;
  const warnings = lintComposeOffline(bad);
  assert.ok(warnings.some(w => w.line === 2 && w.message.includes('табуляцию')));
  assert.ok(warnings.some(w => w.line === 5 && w.message.includes('Дублирующееся')));
});

test('Docker: parses docker compose config error line numbers', () => {
  const stderr = `yaml: line 14: mapping values are not allowed in this context\nservices.app.ports: invalid port`;
  const warnings = parseDockerComposeErrors(stderr);
  assert.equal(warnings.length, 2);
  assert.equal(warnings[0].line, 14);
});

test('Docker: appends minimal service (name, image, network, volume)', () => {
  const base = `services:\n  web:\n    image: nginx\n`;
  const res = appendMinimalService(base, {
    name: 'redis',
    image: 'redis:7-alpine',
    network: 'backend',
    volume: './redis-data:/data'
  });
  assert.ok(res.includes('  redis:'));
  assert.ok(res.includes('    image: redis:7-alpine'));
  assert.ok(res.includes('      - backend'));
  assert.ok(res.includes('      - ./redis-data:/data'));
  assert.ok(res.includes('networks:\n  backend:'));
});

test('Docker: parses docker ps JSON lines output', () => {
  const jsonLines = `{"ID":"abc","Names":"web-1","Image":"nginx","State":"running","Status":"Up 2 hours","Ports":"0.0.0.0:80->80/tcp"}\n`;
  const list = parseDockerPsJsonLines(jsonLines);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'web-1');
  assert.equal(list[0].state, 'running');
});
