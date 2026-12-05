import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

for (const [url, heading] of [
  ['/privacy-policy', 'Privacy Policy'],
  ['/account-deletion', 'Delete your Atarashi account'],
] as const) {
  test(`GET ${url} serves a public HTML page`, async () => {
    const app = buildApp();
    const response = await app.inject({ method: 'GET', url });

    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers['content-type']), /^text\/html/);
    assert.ok(response.body.includes(`<h1>${heading}</h1>`));
    assert.ok(response.body.includes('info@atarashiin.org'));
    await app.close();
  });
}
