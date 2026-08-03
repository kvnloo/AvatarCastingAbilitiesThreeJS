export function connectGame(commands) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
  const url = new URL('/game-control/game', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket;
  let timer;
  let closed = false;
  function connect() {
    const peer = new WebSocket(url);
    socket = peer;
    peer.addEventListener('message', async (event) => {
      const { id, command } = JSON.parse(event.data);
      let result;
      try { result = await commands.run(command); } catch (error) {
        console.error('[game-control]', error);
        result = { error: 'game_error' };
      }
      if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ id, result }));
    });
    peer.addEventListener('close', () => {
      if (!closed) timer = setTimeout(connect, 2000);
    });
  }
  connect();
  addEventListener('pagehide', () => {
    closed = true;
    clearTimeout(timer);
    socket.close();
  });
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    closed = false;
    connect();
  });
}
