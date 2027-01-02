import { expect, it } from 'vitest';
import { createFederationTest } from './helpers/federation';

it.each(['version-first', 'loaded-first'] as const)(
  'destructures an awaited import() of a remote (%s)',
  async (shareStrategy) => {
    const { app, open } = await createFederationTest();
    const remote = await app({
      files: { 'index.html': '<!doctype html>', 'widget.js': 'export const value = "widget";' },
      federation: { name: 'remote', exposes: { './Widget': './widget.js' } },
    });
    const host = await app({
      files: {
        'index.html': '<p id="result"></p><script type="module" src="/app.js"></script>',
        'app.js': `
          async function load() {
            const { value } = await import('remote/Widget');
            return value;
          }
          const { value } = await import('remote/Widget');
          document.querySelector('#result').textContent = [value, await load()].join();
        `,
      },
      remotes: { remote },
      federation: { name: 'host', shareStrategy },
    });

    const { page, pageErrors, waitFor } = await open(host);
    await waitFor(() => document.querySelector('#result')?.textContent);
    expect(await page.locator('#result').textContent()).toBe('widget,widget');
    expect(pageErrors).toEqual([]);
  },
  45_000
);

it('keeps default exports that are null or have a "default" key', async () => {
  const { app, open } = await createFederationTest();
  const remote = await app({
    files: {
      'main.js': '',
      'themes.js': `export default { default: 'light', dark: 'black' };`,
      'empty.js': 'export default null;',
    },
    federation: { name: 'remote', exposes: { './themes': './themes.js', './empty': './empty.js' } },
  });
  const host = await app({
    files: {
      'main.js': `import themes from 'remote/themes';
        import empty from 'remote/empty';
        document.body.textContent = JSON.stringify([themes, empty]);`,
    },
    remotes: { remote },
    federation: { name: 'host' },
  });

  const { page } = await open(host);

  await expect
    .poll(async () => JSON.parse((await page.textContent('body')) || 'null'))
    .toEqual([{ default: 'light', dark: 'black' }, null]);
}, 45_000);
