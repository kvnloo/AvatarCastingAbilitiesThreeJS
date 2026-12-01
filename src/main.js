import { App } from './core/App.js';
import { LoadingScreen } from './ui/HUD.js';
import { Immersive } from './ui/Immersive.js';

/**
 * Entry point.
 *
 * Everything interesting lives in `core/App.js`; this file only wires the app
 * to the page and reports fatal boot errors somewhere the user can see them.
 */
const canvas = document.getElementById('viewport');

async function boot() {
  try {
    const app = new App(canvas);
    await app.load();
    const immersive = new Immersive(canvas);
    if (import.meta.env.DEV) {
      const [{ GameCommands }, { connectGame }] = await Promise.all([
        import('./control/GameCommands.js'), import('./control/connectGame.js')
      ]);
      connectGame(new GameCommands(app, immersive));
    }

    // Handy for poking at the scene from the console.
    window.app = app;
    window.load_scene = (id, mode) => app.load_scene(id, mode);
  } catch (error) {
    console.error('[boot] failed to start', error);
    new LoadingScreen().fail(
      error?.message ? `Failed to start: ${error.message}` : 'Failed to start — see the console.'
    );
  }
}

boot();
