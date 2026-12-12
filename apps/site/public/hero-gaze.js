(() => {
  const portrait = document.querySelector('.hero-portrait img');
  if (!portrait) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let pointer = null;
  let frame = 0;
  let row = 0;

  function draw() {
    frame = 0;
    const { left, top, width, height } = portrait.getBoundingClientRect();
    if (!width || !height) return;
    // Measure in the original 64px artwork, relative to the midpoint between the eyes.
    const dx = ((pointer.x - left) * 64) / width - 32;
    const dy = ((pointer.y - top) * 64) / height - 39;
    const centered = Math.abs(dx) <= 12 && Math.abs(dy) <= 4;
    // Rows: forward, eight directions clockwise from east, then the CSS hover blink.
    const next = centered ? 0 : 1 + ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8);
    if (next === row) return;
    row = next;
    portrait.style.objectPosition = `50% ${(row * 100) / 9}%`;
  }

  function schedule() {
    if (pointer && !frame) frame = requestAnimationFrame(draw);
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    pointer = null;
    row = 0;
    portrait.style.removeProperty('object-position');
  }

  function track(event) {
    if (event.pointerType !== 'mouse' || reducedMotion.matches) return;
    pointer = { x: event.clientX, y: event.clientY };
    schedule();
  }

  const sprite = new Image();
  sprite.src = '/public/hero-gaze.png';
  sprite.decode().then(
    () => {
      portrait.src = sprite.src;
      window.addEventListener('pointermove', track);
      window.addEventListener('scroll', schedule);
      window.addEventListener('resize', schedule);
      document.documentElement.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'mouse') reset();
      });
      window.addEventListener('blur', reset);
      window.addEventListener('pagehide', reset);
      reducedMotion.addEventListener('change', reset);
    },
    () => {
      // The original two-frame portrait still works without the gaze artwork.
    },
  );
})();
