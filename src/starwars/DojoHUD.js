export function dojoHUD(root, game) {
  const panel = document.createElement('section');
  panel.className = 'dojo-hud';
  panel.hidden = true;
  panel.innerHTML = `<header><span>JEDI TRAINING SIMULATOR</span><strong>Star Wars Dojo</strong><output data-input></output></header>
  <div class="dojo-status"><output data-status aria-live="polite"></output><progress aria-label="Force charge" max="1" value="0"></progress><output data-score></output></div>
  <div class="dojo-lesson"><output data-lesson></output><span data-goal></span><button type="button" data-action="next" hidden></button><button type="button" data-action="restart" hidden>Restart drill</button></div>
  <details><summary>Controller &amp; training</summary><div class="dojo-controls">
  <button type="button" data-action="remote">Connect Wii Remote</button><button type="button" data-action="mouse">Mouse / keyboard</button>
  <button type="button" data-action="camera">Camera hand</button><button type="button" data-action="center">Recenter</button>
  <button type="button" data-action="demo">Simulate</button><button type="button" data-action="replay">Replay gesture run</button><button type="button" data-action="tracked">Replay gyro run</button>
  <button type="button" data-action="record">Start recording</button><label>Load recording <input type="file" accept=".json,application/json"></label>
  <button type="button" data-action="audio" aria-pressed="false">Recorded audio (online)</button>
  <button type="button" data-action="practice">Practice from lesson 1</button>
  <label><input type="checkbox" data-wheels checked> Training wheels</label><label><input type="checkbox" data-left> Left hand / seated setup</label>
  <label>Form difficulty <input type="range" min="0" max="100" value="25"><output data-difficulty>25</output></label>
  <p>Use the wrist strap and clear the area. Short seated motions are enough.</p>
  <p>Remote: B guard, − recenter, A + ↑ push / ↓ pull / → grab (↑ then release to throw). Nunchuk: Z charge, tilt forward/back to select; C grab.</p>
  <p>Keys: J/K/L cut, Shift guard, U push / I pull / O grab (U then release to throw), R center, Esc cancel. Hold and release each Force key. Aim with the pointer.</p>
  </div></details>`;
  root.append(panel);
  const find = (s) => panel.querySelector(s);
  const status = find('[data-status]'), input = find('[data-input]'), score = find('[data-score]'), meter = find('progress');
  panel.addEventListener('click', (event) => {
    const action = event.target.dataset.action;
    if (action) game.action(action, event.target);
  });
  panel.addEventListener('input', () => {
    game.wheels = find('[data-wheels]').checked;
    game.left = find('[data-left]').checked;
    game.difficulty = Number(find('[type=range]').value);
    find('[data-difficulty]').value = game.difficulty;
  });
  find('[type=file]').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 8_000_000) throw new Error('Too large');
      const recording = JSON.parse(await file.text());
      if (game.active) game.play(recording, false);
    } catch { game.message = 'Recording could not be read'; }
    event.target.value = '';
  });
  const lesson = find('[data-lesson]'), goal = find('[data-goal]'), next = find('[data-action=next]'), restart = find('[data-action=restart]');
  return { panel, update(label, message, value, stats, drill) {
    if (input.value !== label) input.value = label;
    if (status.value !== message) status.value = message;
    if (score.value !== stats) score.value = stats;
    meter.value = value;
    const title = `${drill.title}${drill.count === null ? '' : ` · ${drill.count}/3`}`;
    if (lesson.value !== title) lesson.value = title;
    if (goal.textContent !== drill.prompt) goal.textContent = drill.prompt;
    next.hidden = !drill.next;
    if (drill.next && next.textContent !== `Next: ${drill.next}`) next.textContent = `Next: ${drill.next}`;
    restart.hidden = !drill.restart;
  } };
}
