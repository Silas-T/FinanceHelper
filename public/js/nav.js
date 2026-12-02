/**
 * nav.js
 * ------
 * Injects the shared navigation into every app page so it only has to be
 * maintained in ONE place.
 *
 * Usage in an HTML page:
 *   <nav class="nav" id="app-nav"></nav>
 *   <script src="/js/nav.js"></script>
 */

// Menu items in the order they appear in the menu.
// Only pages that actually exist are listed here, so no link ever leads to a
// 404 page. Each feature adds its own entry in the same commit that adds its
// page (e.g. "Accounts" with the accounts page).
const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard' },
];

function renderNav() {
  const nav = document.getElementById('app-nav');
  if (!nav) return;

  // Current path without ".html" to highlight the active menu item
  const current = window.location.pathname.replace(/\.html$/, '');

  const links = NAV_ITEMS.map((item) => {
    const active = current === item.href ? ' aria-current="page"' : '';
    return `<li><a href="${item.href}"${active}>${item.label}</a></li>`;
  }).join('');

  nav.innerHTML = `
    <div class="nav__bar">
      <a class="nav__brand" href="/dashboard">FinanceHelper</a>
      <button class="nav__toggle" type="button" aria-expanded="false" aria-controls="nav-links">
        ☰<span class="sr-only">Open menu</span>
      </button>
    </div>
    <ul class="nav__links" id="nav-links">
      ${links}
    </ul>`;

  // Open/close the burger menu on phones
  const toggle = nav.querySelector('.nav__toggle');
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('nav--open');
    toggle.setAttribute('aria-expanded', String(open));
  });
}

document.addEventListener('DOMContentLoaded', renderNav);
