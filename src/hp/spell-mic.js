class SpellMic extends AudioWorkletProcessor {
  frame = new Float32Array(Math.round(sampleRate * 0.02));
  offset = 0;
  index = 0;

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (const sample of channel) {
      this.frame[this.offset++] = sample;
      if (this.offset !== this.frame.length) continue;
      this.port.postMessage({ pcm: this.frame, index: this.index, end: (currentFrame + 128) / sampleRate }, [this.frame.buffer]);
      this.index += this.offset;
      this.frame = new Float32Array(this.offset);
      this.offset = 0;
    }
    return true;
  }
}
registerProcessor('spell-mic', SpellMic);
