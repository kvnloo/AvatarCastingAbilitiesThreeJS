const MAX_FRAME = 2 * 1024 * 1024;
const encoder = new TextEncoder();

function indexOf(bytes, marker, offset = 0) {
  for (let i = offset; i <= bytes.length - marker.length; i++) {
    if (bytes[i] === marker[0] && marker.every((byte, j) => bytes[i + j] === byte)) return i;
  }
  return -1;
}

export async function* jpegFrames(response) {
  const contentType = response.headers.get('content-type') ?? '';
  const boundary = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!response.ok || !contentType.startsWith('multipart/') || !boundary || !response.body) {
    throw new Error('Expected an MJPEG multipart stream');
  }
  const marker = encoder.encode(`--${boundary[1] ?? boundary[2]}`);
  const headersEnd = encoder.encode('\r\n\r\n');
  const reader = response.body.getReader();
  let buffer = new Uint8Array();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const bytes = new Uint8Array(buffer.length + value.length);
      bytes.set(buffer);
      bytes.set(value, buffer.length);
      buffer = bytes;
      let start = indexOf(buffer, marker);
      while (start >= 0) {
        const end = indexOf(buffer, marker, start + marker.length);
        if (end < 0) break;
        const data = indexOf(buffer, headersEnd, start + marker.length) + headersEnd.length;
        if (data > start + marker.length && end - data <= MAX_FRAME && buffer[data] === 255 && buffer[data + 1] === 216) {
          yield new Blob([buffer.slice(data, end - 2)], { type: 'image/jpeg' });
        }
        start = end;
      }
      if (start > 0) buffer = buffer.slice(start);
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

  async run(onFrame, parentSignal) {
    const signal = AbortSignal.any([this.controller.signal, parentSignal]);
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.controller.abort(new Error('MJPEG timed out')), 2500);
    };
    arm();
    try {
      const response = await fetch('./body-camera', { signal, cache: 'no-store' });
      for await (const frame of jpegFrames(response)) {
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
