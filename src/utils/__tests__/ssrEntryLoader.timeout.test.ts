import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInstance } from '@module-federation/runtime';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import ssrEntryLoaderPlugin from '../ssrEntryLoader';

const requests: string[] = [];
const server = createServer((request) => void requests.push(request.url!)); // Never answers.
beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

function loadRemote(file: string, fetch?: () => Promise<Response>) {
  const { port } = server.address() as AddressInfo;
  const name = `${file}${fetch ? 'Hook' : ''}`;
  return createInstance({
    name: `host-${name}`,
    remotes: [{ name, type: 'module', entry: `http://127.0.0.1:${port}/${file}` }],
    plugins: [{ name: 'app', fetch }, ssrEntryLoaderPlugin({ fetchTimeoutMs: 20 })],
  }).loadRemote(`${name}/App`);
}

it.each(['remoteEntry.js', 'remoteEntry.ssr.js', 'mf-manifest.json'])(
  'gives up on a remote that never answers (%s)',
  async (file) => {
    await expect(loadRemote(file)).rejects.toThrow('aborted due to timeout');
  }
);

it("leaves manifest requests to an app's own fetch hook", async () => {
  requests.length = 0;
  const fetch = vi.fn(async () => new Response('{}'));
  await expect(loadRemote('mf-manifest.json', fetch)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
  expect(requests).toEqual([]);
});
