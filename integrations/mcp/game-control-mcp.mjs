#!/usr/bin/env node
// Bending game control as a stdio MCP server (no dependencies). It forwards one validated JSON
// command at a time to the game's loopback bridge (POST /game-control/command) and never
// widens it: the Vite bridge still validates shape and bounds, and the game tab applies changes
// live without a reload. Hermes: `hermes mcp add bending-game --command node --args <this file>`.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { TUNABLES } from '../../src/control/tunables.js';
import { validCommand } from '../../src/control/commands.js';

const BRIDGE = process.env.GAME_CONTROL_URL ?? 'http://127.0.0.1:5180/game-control/command';
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/game-control\/command$/.test(BRIDGE)) {
  throw new Error('GAME_CONTROL_URL must be the loopback game bridge');
}

const tunables = Object.entries(TUNABLES).map(([key, t]) => `${key} ${t.min}..${t.max}: ${t.about}`).join('\n');
const tools = [
  {
    name: 'game_state',
    description: 'Read the live bending game: mode, element, scene, scenes, tuning values with defaults and bounds, camera source, tutorial lesson/step. Call before relative changes ("stronger", "a bit less").',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'game_tune',
    description: `Set one live engine parameter; applies instantly, no reload. Multipliers default to 1. For "stronger/more" raise about 1.5x, "much" 2x, "less" divide; stay inside bounds.\n${tunables}`,
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key', 'value'],
      properties: { key: { type: 'string', enum: Object.keys(TUNABLES) }, value: { type: 'number' } }
    }
  },
  {
    name: 'game_command',
    description: 'Send one other game command (JSON object with "command"). Commands: load_scene {id from game_state.scenes}; set_element {element fire|water|earth|wind|auto} (debug pin; the form he performs normally picks the element, auto restores that); set_mode {mode cast|walk|force}; cast {move|gesture, aim?}; spawn/despawn {target left|center|right}; camera {preset close|default|wide} (in-game view); set_camera {source s22|s25} (which phone feeds body tracking); tutorial {action show|hide|next|reset|select|step|set, element?, lesson?, step? 1-based, precision? 0-100, assist? bool}; scan {action start|stop} (body scan / calibration); reset {scope? effects|tuning|all}; set_difficulty {level}; training_wheels {on}; immersive {on}; say {text}.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['command'],
      properties: { command: { type: 'object', description: 'e.g. {"command":"load_scene","id":"earth-rumble"}' } }
    }
  },
  {
    name: 'game_screenshot',
    description: 'Save a JPEG of the rendered game canvas (no reload) and return its path.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', description: 'absolute .jpg path; default in the system temp dir' } } }
  }
];

async function send(command) {
  if (!validCommand(command)) return { status: 400, body: { error: 'invalid_command' } };
  const response = await fetch(BRIDGE, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
    signal: AbortSignal.timeout(6000)
  });
  return { status: response.status, body: await response.json() };
}

async function call(name, args = {}) {
  if (name === 'game_state') return send({ command: 'get_state' });
  if (name === 'game_tune') return send({ command: 'tune', key: args.key, value: args.value });
  if (name === 'game_command') {
    if (args.command?.command === 'screenshot') return { status: 400, body: { error: 'use_game_screenshot' } };
    return send(args.command);
  }
  if (name === 'game_screenshot') {
    const { status, body } = await send({ command: 'screenshot' });
    if (status !== 200) return { status, body };
    const path = resolve(args.path ?? `${process.env.TMPDIR ?? '/tmp'}/bending-game-${Date.now()}.jpg`);
    if (!path.endsWith('.jpg')) return { status: 400, body: { error: 'path_must_end_in_jpg' } };
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(body.image.split(',')[1], 'base64'));
    return { status, body: { path, width: body.width, height: body.height } };
  }
  throw new Error(`unknown tool ${name}`);
}

const reply = (id, result, error) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...(error ? { error } : { result }) })}\n`);

createInterface({ input: process.stdin }).on('line', async (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  const { id, method, params } = message;
  if (id === undefined) return; // notifications
  try {
    if (method === 'initialize') {
      reply(id, { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'bending-game', version: '1.0.0' } });
    } else if (method === 'tools/list') reply(id, { tools });
    else if (method === 'tools/call') {
      const { status, body } = await call(params.name, params.arguments);
      reply(id, { content: [{ type: 'text', text: JSON.stringify({ status, ...body }) }], isError: status !== 200 });
    } else if (method === 'ping') reply(id, {});
    else reply(id, null, { code: -32601, message: `method not found: ${method}` });
  } catch (error) {
    reply(id, { content: [{ type: 'text', text: JSON.stringify({ error: String(error.message ?? error) }) }], isError: true });
  }
});
