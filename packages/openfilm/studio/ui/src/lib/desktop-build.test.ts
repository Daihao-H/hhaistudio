import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktopAvailability } from './desktop-build.ts';

/* This computer, as the page sees it. The page runs in a browser; here the globals stand in for it. */
const asComputer = (platform: string, userAgent: string) => {
  Object.defineProperty(globalThis, 'navigator', { value: { platform, userAgent }, configurable: true });
};

/* Studio's answer, and the addresses it was asked for. */
const studioSays = (answer: unknown, ok = true) => {
  const asked: string[] = [];
  Object.defineProperty(globalThis, 'fetch', {
    value: async (url: string) => { asked.push(url); return { ok, json: async () => answer }; },
    configurable: true,
  });
  return asked;
};

const WINDOWS = { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

test('an installer of ours to offer: Studio says there is one, for this computer', async () => {
  asComputer(WINDOWS.platform, WINDOWS.userAgent);
  const url = 'https://example.com/download/desktop/win/x64/HHAIStudio-Setup-x64.exe';
  const asked = studioSays({ available: true, url });
  assert.deepEqual(await desktopAvailability(), { available: true, url });
  assert.deepEqual(asked, ['/api/desktop?os=win&arch=x64'], "asked with this computer's system and chip");
});

test('a build that publishes no installer offers nothing', async () => {
  asComputer(WINDOWS.platform, WINDOWS.userAgent);
  studioSays({ available: false });
  assert.deepEqual(await desktopAvailability(), { available: false });
});

test('a Studio that cannot be reached offers nothing, rather than raising', async () => {
  asComputer(WINDOWS.platform, WINDOWS.userAgent);
  Object.defineProperty(globalThis, 'fetch', {
    value: async () => { throw new Error('Studio is gone'); },
    configurable: true,
  });
  assert.deepEqual(await desktopAvailability(), { available: false }, 'a failure is an absence, not an error');
});

test('a Studio that answers with a refusal offers nothing', async () => {
  asComputer(WINDOWS.platform, WINDOWS.userAgent);
  studioSays({ available: false }, false);
  assert.deepEqual(await desktopAvailability(), { available: false });
});

test('a computer with no desktop app is asked nothing at all', async () => {
  asComputer('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
  const asked = studioSays({ available: true, url: 'https://example.com/download/desktop' });
  assert.deepEqual(await desktopAvailability(), { available: false });
  assert.deepEqual(asked, [], 'no system means no build to ask about');
});
