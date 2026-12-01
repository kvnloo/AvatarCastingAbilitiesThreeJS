import { App } from './core/App.js';
import { LoadingScreen } from './ui/HUD.js';
import { Immersive } from './ui/Immersive.js';
import { AudioEngine } from './audio/AudioEngine.js';

/**
 * Entry point.
 *
 * Everything interesting lives in `core/App.js`; this file only wires the app
 * to the page and reports fatal boot errors somewhere the user can see them.
 */
const canvas = document.getElementById('viewport');

async function boot() {
  try {
    const audio = new AudioEngine();
    const button = document.getElementById('sound-toggle');
    const volume = document.getElementById('sound-volume');
    const syncSound = () => {
      button.textContent = audio.enabled ? 'Sound on' : 'Muted';
      button.setAttribute('aria-pressed', String(audio.enabled));
      volume.value = audio.preferences.volume;
    };
    button.addEventListener('click', async () => { await audio.toggle(); syncSound(); });
    volume.addEventListener('input', () => audio.setPreferences({ ...audio.preferences, volume: volume.valueAsNumber }));
    syncSound();
    const immersive = new Immersive(canvas, () => void audio.unlock());
    const app = new App(canvas, audio);
    await app.load();
    if (new URLSearchParams(location.search).get('aang') === 'trellis') {
      try {
        const { addTrellisPreview } = await import('./core/trellisPreview.js');
        await addTrellisPreview(app);
        app.hud.showToast('TRELLIS Aang preview · static mesh');
      } catch (error) {
        console.warn('[trellis preview]', error);
        app.hud.showToast('TRELLIS preview unavailable');
      }
    }
    if (import.meta.env.DEV) {
      const [{ GameCommands }, { connectGame }] = await Promise.all([
        import('./control/GameCommands.js'), import('./control/connectGame.js')
      ]);
      connectGame(new GameCommands(app, immersive));
    }

    // Handy for poking at the scene from the console.
    window.app = app;
    // Point-and-click with the hand (raised open palm arms it); reads the running hand tracker.
    const { HandCursor } = await import('./ui/handCursor.js');
    app.handCursor = new HandCursor(app).start();
    window.load_scene = (id, mode) => app.load_scene(id, mode);
  } catch (error) {
    console.error('[boot] failed to start', error);
    new LoadingScreen().fail(
      error?.message ? `Failed to start: ${error.message}` : 'Failed to start — see the console.'
    );
  }
}

boot();
