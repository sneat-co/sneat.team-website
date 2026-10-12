// Redirect behavior for the merged sneat.team domain.
//
// Run: node --test (or `pnpm test`). No network, KV, or Wrangler needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import worker from '../worker.js';

test('apex redirects to the Team landing and collapses the path', async () => {
  const request = new Request('https://sneat.team/old/path');
  const response = await worker.fetch(request);

  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), 'https://sneat.work/team/');
});

test('apex preserves encoded query parameters', async () => {
  const request = new Request(
    'https://sneat.team/invite/abc?next=%2Fteam%2Fmembers&token=a%2Bb',
  );
  const response = await worker.fetch(request);

  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get('location'),
    'https://sneat.work/team/?next=%2Fteam%2Fmembers&token=a%2Bb',
  );
});

test('www redirects to the Team landing and preserves its query', async () => {
  const request = new Request('https://www.sneat.team/?campaign=autumn');
  const response = await worker.fetch(request);

  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), 'https://sneat.work/team/?campaign=autumn');
});

test('app redirects preserve the encoded deep-link path and query', async () => {
  const request = new Request(
    'https://app.sneat.team/workspaces/acme%2Fops?return=%2Ffiles%3Fkind%3Dshared',
  );
  const response = await worker.fetch(request);

  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get('location'),
    'https://app.sneat.work/workspaces/acme%2Fops?return=%2Ffiles%3Fkind%3Dshared',
  );
});
