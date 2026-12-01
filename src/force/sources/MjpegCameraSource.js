const MAX_FRAME = 2 * 1024 * 1024;
/**
 * Where each phone's MJPEG comes from, tried in order. DroidCam serves one client at a time, so
 * camhub (rift-jarvis/jarvis/camhub.py, 127.0.0.1:18790) holds each phone once and fans it out;
 * the S25 tries camhub first and falls back to the dev server's /body-camera-s25 proxy.
 */
export const CAMERA_URLS = {
  s22: ['./body-camera'],
  s25: ['http://127.0.0.1:18790/s25', './body-camera-s25']
};
const encoder = new TextEncoder();

function boundaryAt(bytes, marker, offset = 0) {
  for (let i = offset; i <= bytes.length - marker.length; i++) {
    if (bytes[i] === marker[0] && (i === 0 || (bytes[i - 2] === 13 && bytes[i - 1] === 10)) && marker.every((byte, j) => bytes[i + j] === byte)) return i;
  }
  return -1;
}

export async function* jpegFrames(response) {
  const contentType = response.headers.get('content-type') ?? '';
  const boundary = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!response.ok || !contentType.startsWith('multipart/') || !boundary || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Expected an MJPEG multipart stream');
  }
  const token = boundary[1] ?? boundary[2];
  // DroidCam includes the leading -- in both the parameter and the wire delimiter.
  const candidates = [`--${token}`, ...(token.startsWith('--') ? [token] : [])]
    .map((marker) => encoder.encode(`${marker}\r\n`));
  const reader = response.body.getReader();
  let marker, buffer = new Uint8Array();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const bytes = new Uint8Array(buffer.length + value.length);
      bytes.set(buffer);
      bytes.set(value, buffer.length);
      buffer = bytes;
      marker ??= candidates.find((candidate) => boundaryAt(buffer, candidate) >= 0);
      if (!marker) {
        if (buffer.length > 4096) throw new Error('Missing MJPEG delimiter');
        continue;
      }
      for (;;) {
        const start = boundaryAt(buffer, marker);
        if (start < 0) break;
        if (start > 0) buffer = buffer.slice(start);
        let headerEnd = marker.length;
        for (; headerEnd + 3 < buffer.length && headerEnd < 4096; headerEnd++) {
          if (buffer[headerEnd] === 13 && buffer[headerEnd + 1] === 10 && buffer[headerEnd + 2] === 13 && buffer[headerEnd + 3] === 10) break;
        }
        if (headerEnd >= 4096) throw new Error('MJPEG part headers too large');
        if (headerEnd + 3 >= buffer.length) break;
        const headers = new TextDecoder().decode(buffer.subarray(marker.length, headerEnd));
        const size = /^content-length:[ \t]*(\d+)[ \t]*\r?$/im.exec(headers);
        const data = headerEnd + 4;
        let end, next;
        if (size) {
          // DroidCam does not insert CRLF between the JPEG EOI and the next boundary.
          const length = Number(size[1]);
          if (length < 4 || length > MAX_FRAME) throw new Error('Invalid MJPEG content length');
          end = next = data + length;
          if (buffer.length < end) break;
        } else {
          const closing = marker.slice();
          closing.set([45, 45], closing.length - 2);
          const open = boundaryAt(buffer, marker, data);
          const close = boundaryAt(buffer, closing, data);
          next = open < 0 ? close : close < 0 ? open : Math.min(open, close);
          if (next < 0) break;
          end = next - 2;
        }
        if (end - data >= 4 && end - data <= MAX_FRAME && buffer[data] === 255 && buffer[data + 1] === 216 && buffer[end - 2] === 255 && buffer[end - 1] === 217) {
          yield new Blob([buffer.slice(data, end)], { type: 'image/jpeg' });
        }
        buffer = buffer.slice(next);
      }
      if (buffer.length > MAX_FRAME + 4096) throw new Error('MJPEG frame too large');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export class MjpegCameraSource {
  canvas = document.createElement('canvas');
  context = this.canvas.getContext('2d');
  controller = new AbortController();

  constructor(source = 's22') {
    this.source = source;
  }

  async run(onFrame, parentSignal) {
    const signal = AbortSignal.any([this.controller.signal, parentSignal]);
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.controller.abort(new Error('MJPEG timed out')), 2500);
    };
    arm();
    try {
      let frames;
      for (const url of CAMERA_URLS[this.source] ?? [`./body-camera-${this.source}`]) {
        // A busy DroidCam answers 200 with an HTML page: only a multipart stream counts.
        const response = await fetch(url, { signal, cache: 'no-store', headers: { Accept: 'multipart/x-mixed-replace' } }).catch(() => {
          signal.throwIfAborted();
          return null;
        });
        if (response?.ok && response.headers.get('content-type')?.startsWith('multipart/')) {
          frames = jpegFrames(response);
          break;
        }
        await response?.body?.cancel().catch(() => {});
      }
      if (!frames) throw new Error(`No MJPEG stream for ${this.source}`);
      for await (const frame of frames) {
        const at = performance.now();
        arm();

        const bitmap = await createImageBitmap(frame);
        try {
          signal.throwIfAborted();
          if (this.canvas.width !== bitmap.width || this.canvas.height !== bitmap.height) {
            this.canvas.width = bitmap.width;
            this.canvas.height = bitmap.height;
          }
          this.context.drawImage(bitmap, 0, 0);
          onFrame(this.canvas, at);
        } finally {
          bitmap.close();
        }
      }
      throw new Error('MJPEG stream ended');
    } finally {
      clearTimeout(timer);
    }
  }
}
