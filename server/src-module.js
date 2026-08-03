/**
 * Load a game module the dev server shares with the page (command schema, sensor checks).
 *
 * A static import here would make the file a vite.config dependency, and Vite answers
 * any edit to a config dependency by restarting the dev server, which reloads every
 * open game tab. Through Vite's SSR module graph an edit is picked up on the next
 * call instead. Outside Vite (plain node tests) it is an ordinary dynamic import.
 */
export function srcModule(server, file) {
  if (server?.ssrLoadModule) return () => server.ssrLoadModule(file);
  const url = new URL(`..${file}`, import.meta.url).href;
  return () => import(url);
}
