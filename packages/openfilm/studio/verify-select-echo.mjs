// TEMPORARY verification script (deleted after the run).
// What does ModelFolderSection receive as selectedId after a DOWNLOADED model is chosen?
// The server is started in an isolated home; a fake local weight file makes 'ace-step-1.5-turbo'
// an installed+on external model, so it is offered as a downloaded model of the music kind.
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startStudio } from './server/server.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'of-select-echo-'));
const home = join(scratch, 'home');
const weights = join(scratch, 'weights');
const library = join(scratch, 'library');
mkdirSync(home, { recursive: true });
mkdirSync(weights, { recursive: true });
mkdirSync(library, { recursive: true });
/* a .gguf the scanner reads as the ace_step family → the external model 'ace-step-1.5-turbo' */
writeFileSync(join(weights, 'ace-step-1.5-turbo-q8_0.gguf'), 'not a real model');

process.env.OPENFILM_HOME = home;
process.env.OPENFILM_LIBRARY = library;
process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
process.env.OPENFILM_LIBRARY_CACHE = join(scratch, 'cache');
process.env.HHAI_SFX_WEIGHTS = weights;
mkdirSync(process.env.OPENFILM_TRASH_DIR, { recursive: true });

const studio = await startStudio({ port: 0, openBrowser: () => {}, quietMs: 150 });
const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const show = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

try {
  console.log('--- 1. the models the UI offers (GET /api/local-models) ---');
  const models = await (await api('/api/local-models')).json();
  show('models', models.models.map((m) => ({ id: m.id, kind: m.kind, installed: m.installed, on: m.on })));

  console.log('\n--- 2. the folders state the UI reads (GET /api/local-models/folders?kind=music) ---');
  const before = await (await api('/api/local-models/folders?kind=music')).json();
  show('folders.selected (the dropdown value today)', before.selected);

  console.log('\n--- 3. can a DOWNLOADED id be written into the per-kind selected? (PUT .../folders/selected) ---');
  const putDownloaded = await api('/api/local-models/folders/selected?kind=music', { method: 'PUT', body: { id: 'ace-step-1.5-turbo' } });
  show('status', putDownloaded.status);
  show('body', await putDownloaded.json());

  console.log('\n--- 4. what the frontend actually sends for a downloaded model (scanId = null) ---');
  const putNull = await api('/api/local-models/folders/selected?kind=music', { method: 'PUT', body: { id: null } });
  const afterNull = await putNull.json();
  show('status', putNull.status);
  show('folders.selected after it', afterNull.selected);

  console.log('\n--- 5. the providers truth (PUT /api/providers/use, as selectModel does) ---');
  const use = await api('/api/providers/use', { method: 'PUT', body: { verb: 'music', provider: 'local', model: 'ace-step-1.5-turbo' } });
  const state = await use.json();
  show('status', use.status);
  show('providers.use.music', state.use?.music);
  show('providers.model.music (the id the UI could read back)', state.model?.music);

  console.log('\n--- 6. the folders state the UI reads again, after choosing the downloaded model ---');
  const after = await (await api('/api/local-models/folders?kind=music')).json();
  show('folders.selected (what ModelFolderSection gets as selectedId)', after.selected);
  show('folders.selectedLost', after.selectedLost ?? false);

  console.log('\n--- 7. the same for a SCANNED model (a .gguf in the model root) ---');
  const root = join(scratch, 'models');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'ace-step-1.5-turbo-q8_0.gguf'), 'not a real model');
  await api('/api/local-models/folders/root?kind=music', { method: 'PUT', body: { path: root } });
  const scanned = await (await api('/api/local-models/folders?kind=music')).json();
  show('scanned models', scanned.models.map((m) => m.id));
  const scanId = scanned.models[0]?.id ?? null;
  const putScan = await api('/api/local-models/folders/selected?kind=music', { method: 'PUT', body: { id: scanId } });
  show('PUT selected with the scan id: status', putScan.status);
  const scanState = await (await api('/api/local-models/folders?kind=music')).json();
  show('folders.selected after a scan: choice', scanState.selected);
  const useScan = await api('/api/providers/use', { method: 'PUT', body: { verb: 'music', provider: 'local', model: scanId } });
  const scanProviders = await useScan.json();
  show('providers.use.status', useScan.status);
  show('providers.model.music after the scan: choice', scanProviders.model?.music);

  console.log('\n--- 8. the file behind the scan: choice disappears (the selectedLost case) ---');
  rmSync(join(root, 'ace-step-1.5-turbo-q8_0.gguf'));
  const lost = await (await api('/api/local-models/folders?kind=music')).json();
  show('folders.selected', lost.selected);
  show('folders.selectedLost', lost.selectedLost ?? false);
} finally {
  studio.close();
  rmSync(scratch, { recursive: true, force: true });
}
