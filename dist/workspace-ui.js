(() => {
  function actionButton(label, handler, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (primary) button.className = 'primary';
    button.onclick = handler;
    return button;
  }

  function foldControls(host, title, controls, variant = '') {
    const items = controls.filter(Boolean);
    if (!host || !items.length) return;
    const details = document.createElement('details');
    details.className = 'figma-secondary';
    if (variant) details.classList.add(variant);
    const summary = document.createElement('summary');
    summary.setAttribute('aria-label', title);
    summary.title = title;
    summary.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="13" cy="8" r="1.2"/></svg>';
    const body = document.createElement('div');
    body.className = 'figma-secondary-body';
    body.append(...items);
    details.append(summary, body);
    host.append(details);
    details.onkeydown = event => {
      if (event.key === 'Escape' && details.open) {
        details.open = false;
        summary.focus();
      }
    };
  }

  document.addEventListener('pointerdown', event => {
    for (const popover of document.querySelectorAll('details.figma-secondary[open]')) {
      if (!popover.contains(event.target)) popover.open = false;
    }
  });

  window.YantaiUI = Object.freeze({ actionButton, foldControls });
})();
