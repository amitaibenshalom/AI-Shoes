export function listenForButton({ key, debounceMs, onPress }) {
  let held = false;
  let lastPress = -Infinity;

  window.addEventListener('keydown', event => {
    if (event.key !== key) return;
    event.preventDefault();
    if (event.repeat || held || event.altKey || event.ctrlKey || event.metaKey) return;

    held = true;
    const now = performance.now();
    if (now - lastPress >= debounceMs) onPress();
    lastPress = now;
  });

  window.addEventListener('keyup', event => {
    if (event.key === key) held = false;
  });
  window.addEventListener('blur', () => {
    held = false;
  });
}
