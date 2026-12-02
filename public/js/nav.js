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

// All app pages in the order they appear in the menu
const NAV_ITEMS = [
  { href: '/dashboard',    label: 'Dashboard' },
  { href: '/accounts',     label: 'Accounts' },
  { href: '/transactions', label: 'Income & Expenses' },
  { href: '/analysis',     label: 'Spending analysis' },
  { href: '/assets',       label: 'Assets' },
  { href: '/loans',        label: 'Loans' },
  { href: '/wealth',       label: 'Net worth' },
  { href: '/settings',     label: 'Settings' },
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
      <li class="nav__divider" role="separator"></li>
      <li><button type="button" id="logout-btn">Log out</button></li>
    </ul>`;

  // Open/close the burger menu on phones
  const toggle = nav.querySelector('.nav__toggle');
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('nav--open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  // Log out: delete the cookie on the server, then go to the start page
  nav.querySelector('#logout-btn').addEventListener('click', async () => {
    try {
      await window.api('/auth/logout', { method: 'POST', redirectOn401: false });
    } catch {
      /* Go to the start page even on error – locally the user is "out" anyway */
    }
    window.location.href = '/';
  });
}

document.addEventListener('DOMContentLoaded', renderNav);
