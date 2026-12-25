// Phone menu
{
  const button = document.querySelector('.menu-button');
  const nav = document.getElementById('site-nav');
  const setOpen = (open) => {
    nav.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Close' : 'Menu';
  };
  button.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
  nav.addEventListener('click', (event) => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
}

// Forms open the visitor's own email app with the message written out, addressed to the church office.
for (const form of document.querySelectorAll('.message-form')) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const lines = [...new FormData(form)].filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`);
    location.href = `mailto:office@worldcommunitychurch.com?subject=${encodeURIComponent(form.dataset.subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
    const note = form.querySelector('.form-note');
    note.textContent = 'Your email app should open with the message ready. Press send there. If it doesn’t open, call 0502 800 198.';
    note.hidden = false;
  });
}
