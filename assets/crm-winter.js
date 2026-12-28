// Seasonal branding is decorative only. Keep the regular wordmark when the asset is offline.
(() => {
  const now = new Date();
  if (now.getMonth() !== 11 && !(now.getMonth() === 0 && now.getDate() <= 15)) return;

  const mark = new Image();
  mark.alt = 'R';
  mark.className = 'crm-winter-mark';
  mark.onload = () => {
    document.querySelectorAll('.login-logo h1 > span:first-child, .topbar-logo > span:first-child').forEach(initial => {
      if (initial.textContent === 'R') initial.replaceWith(mark.cloneNode());
    });
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.href = mark.src;
    document.head.append(icon);
  };
  mark.src = './assets/crm-winter-mark.svg';

  const snow = document.createElement('div');
  snow.className = 'crm-winter-snow';
  snow.setAttribute('aria-hidden', 'true');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(max-width: 700px)');
  function refreshSnow() {
    snow.replaceChildren();
    if (motion.matches || document.hidden) return;
    const count = mobile.matches ? 14 : 36;
    for (let i = 0; i < count; i++) {
      const flake = document.createElement('i');
      const duration = 14 + Math.random() * 15;
      flake.style.left = ((i + Math.random()) / count * 100) + '%';
      flake.style.animationDuration = duration + 's';
      flake.style.animationDelay = -Math.random() * duration + 's';
      flake.style.setProperty('--drift', (Math.random() * 56 - 28) + 'px');
      flake.style.opacity = .33 + Math.random() * .32;
      if (i % 3 === 0) {
        flake.textContent = '❄︎';
        flake.style.fontSize = (mobile.matches ? 11 : 13) + Math.random() * 6 + 'px';
      } else {
        const diameter = 3 + Math.random() * 3 + 'px';
        flake.style.width = flake.style.height = diameter;
      }
      snow.append(flake);
    }
  }
  document.body.append(snow);
  document.addEventListener('visibilitychange', refreshSnow);
  motion.addEventListener('change', refreshSnow);
  mobile.addEventListener('change', refreshSnow);
  refreshSnow();
})();
