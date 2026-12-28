import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const layout = readFileSync(new URL('../src/layouts/Layout.astro', import.meta.url), 'utf8');
const script = layout.match(/<head>[\s\S]*?<script is:inline>([\s\S]*?)<\/script>/)[1];

function page(saved, blocked = false) {
  const storage = new Map([['lt-theme', saved]]);
  const localStorage = {
    getItem(key) { if (blocked) throw Error('blocked'); return storage.get(key); },
    setItem(key, value) { if (blocked) throw Error('blocked'); storage.set(key, value); },
    removeItem(key) { if (blocked) throw Error('blocked'); storage.delete(key); },
  };
  const events = () => ({ addEventListener(name, fn) { this[name] = fn; } });
  const window = events();
  const system = { ...events(), matches: true };
  const dataset = {};
  const document = { ...events(), documentElement: { dataset }, getElementById: () => null };
  runInNewContext(script, { document, window, localStorage, matchMedia: () => system });
  return { storage, window, dataset,
    setDark(value) { system.matches = value; system.change(); },
    select(value) { document.change({ target: { value, matches: () => true } }); },
  };
}

test('初次访问跟随系统，固定外观后不随系统变色，恢复自动时清除偏好', () => {
  const p = page();
  assert.deepEqual(p.dataset, { theme: 'dark', themeMode: 'system' });
  p.setDark(false);
  assert.equal(p.dataset.theme, 'light');
  p.select('dark');
  p.setDark(true);
  p.setDark(false);
  assert.equal(p.dataset.theme, 'dark');
  assert.equal(p.storage.get('lt-theme'), 'dark');
  p.select('system');
  assert.equal(p.storage.has('lt-theme'), false);
  assert.equal(p.dataset.theme, 'light');
  p.setDark(true);
  assert.equal(p.dataset.theme, 'dark');
});

test('兼容旧版偏好，跨标签页与历史页面同步', () => {
  const p = page('light');
  assert.equal(p.dataset.theme, 'light');
  p.storage.set('lt-theme', 'dark');
  p.window.storage({ key: 'lt-theme' });
  assert.equal(p.dataset.themeMode, 'dark');
  p.storage.clear();
  p.window.pageshow({ persisted: true });
  assert.equal(p.dataset.themeMode, 'system');
});

test('存储异常时仍可切换当前页的外观', () => {
  assert.equal(page('invalid').dataset.themeMode, 'system');
  const p = page(undefined, true);
  p.select('light');
  assert.equal(p.dataset.theme, 'light');
  p.select('system');
  assert.equal(p.dataset.theme, 'dark');
});
