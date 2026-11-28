import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pagesUrl, SHOTS } from '../src/cli/screenshots.ts';

test('the page URL is the repo\'s GitHub Pages address', () => {
  assert.equal(pagesUrl('some-owner/activity'), 'https://some-owner.github.io/activity/');
  assert.equal(pagesUrl('Some-Owner/activity'), 'https://some-owner.github.io/activity/', 'Pages hostnames are lowercase');
});

test('a user site repo (owner.github.io) is served from the root', () => {
  assert.equal(pagesUrl('Some-Owner/some-owner.github.io'), 'https://some-owner.github.io/');
});

test('one desktop shot in light mode and one phone shot in dark mode, at the README\'s sizes', () => {
  assert.deepEqual(SHOTS.map(s => [s.file, s.colorScheme, s.viewport.width, s.deviceScaleFactor]),
    [['page-desktop.png', 'light', 1100, 1], ['page-phone.png', 'dark', 390, 2]]);
});
