function progress(el) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const value = Number(el.value);
  const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
  el.style.setProperty('--range-progress', `${pct}%`);
}

function bind(root = document) {
  root.querySelectorAll('input[type="range"]').forEach((el) => {
    if (el.dataset.rangeBound === '1') {
      progress(el);
      return;
    }
    el.dataset.rangeBound = '1';
    progress(el);
    el.addEventListener('input', () => progress(el));
    el.addEventListener('change', () => progress(el));
  });
}

bind();
document.addEventListener('input', (event) => {
  if (event.target instanceof HTMLInputElement && event.target.type === 'range') progress(event.target);
});
window.addEventListener('themechange', () => bind());
const observer = new MutationObserver(() => bind());
observer.observe(document.documentElement, { childList: true, subtree: true });
