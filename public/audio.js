function openMicrophone(signal, timeoutMs) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return Promise.reject(new Error('Microphone recording is unavailable'));
  }

  return new Promise((resolve, reject) => {
    let finished = false;
    const timeout = setTimeout(() => {
      finish(reject, new DOMException('Microphone request timed out', 'TimeoutError'));
    }, timeoutMs);
    const onAbort = () => finish(reject, signal.reason);

    function finish(callback, value) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      callback(value);
    }

    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });

    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      if (finished) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      finish(resolve, stream);
    }, error => finish(reject, error));
  });
}

function createVoiceMeter() {
  if (!window.AudioContext) return null;
  try {
    const context = new AudioContext();
    context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    const samples = new Float32Array(analyser.fftSize);
    let source;
    let activeMs = 0;
    let sampleCount = 0;
    let closed = false;

    return {
      attach(stream) {
        source = context.createMediaStreamSource(stream);
        source.connect(analyser);
      },
      measure(elapsedMs) {
        if (!source || context.state !== 'running') return 0;
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const level = Math.sqrt(energy / samples.length);

        sampleCount++;
        if (level >= 0.018) activeMs += Math.min(elapsedMs, 80);
        return level;
      },
      activity() {
        if (sampleCount === 0) return 'unknown';
        return activeMs >= 175 ? 'voice' : 'quiet';
      },
      close() {
        if (closed) return;
        closed = true;
        source?.disconnect();
        context.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

export async function recordAudio({ durationMs, microphoneTimeoutMs, signal, onStart, onTick, onFinish }) {
  // Start the audio context in the button's user gesture for browsers that require it.
  const meter = createVoiceMeter();
  let stream;
  try {
    stream = await openMicrophone(signal, microphoneTimeoutMs);
    signal.throwIfAborted();
    try {
      meter?.attach(stream);
    } catch (error) {
      console.warn('[AI Shoes] Audio level unavailable', error.name);
    }

    const recorder = new MediaRecorder(stream);
    const tracks = stream.getTracks();

    return await new Promise((resolve, reject) => {
      const chunks = [];
      let endTimer;
      let frame;
      let startedAt;
      let lastFrame;
      let stopping = false;

      function cleanup() {
        clearTimeout(endTimer);
        cancelAnimationFrame(frame);
        signal.removeEventListener('abort', onAbort);
        for (const track of tracks) track.removeEventListener('ended', onDisconnect);
        recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
        tracks.forEach(track => track.stop());
      }

      function fail(error) {
        cleanup();
        if (recorder.state !== 'inactive') recorder.stop();
        chunks.length = 0;
        reject(error);
      }

      const onAbort = () => fail(signal.reason);
      const onDisconnect = () => fail(new DOMException('Microphone disconnected', 'NotReadableError'));

      function tick(now) {
        const remaining = Math.max(0, durationMs - (now - startedAt));
        const level = meter?.measure(now - lastFrame) ?? 0;
        onTick(remaining, durationMs, level);
        lastFrame = now;
        if (remaining > 0) frame = requestAnimationFrame(tick);
      }

      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = event => fail(event.error || new Error('Recording failed'));
      recorder.onstop = () => {
        if (!stopping) return fail(new Error('Recording ended unexpectedly'));
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        chunks.length = 0;
        cleanup();
        if (!audio.size) return reject(new Error('The microphone supplied no recording'));
        resolve({ audio, voiceActivity: meter?.activity() ?? 'unknown' });
      };

      signal.addEventListener('abort', onAbort, { once: true });
      for (const track of tracks) track.addEventListener('ended', onDisconnect, { once: true });

      try {
        recorder.start();
        startedAt = lastFrame = performance.now();
        endTimer = setTimeout(() => {
          stopping = true;
          cancelAnimationFrame(frame);
          onTick(0, durationMs, 0);
          try {
            recorder.stop();
            tracks.forEach(track => track.stop());
            meter?.close();
            onFinish();
          } catch (error) {
            fail(error);
          }
        }, durationMs);
        onStart();
        frame = requestAnimationFrame(tick);
      } catch (error) {
        fail(error);
      }
    });
  } finally {
    stream?.getTracks().forEach(track => track.stop());
    meter?.close();
  }
}
