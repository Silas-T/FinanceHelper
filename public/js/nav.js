/**
 * nav.js
 * ------
 * Injects the shared navigation into every app page so it only has to be
 * maintained in ONE place.
 *
 * Usage in an HTML page:
 *   <nav class="nav" id="app-nav"></nav>
 *   <script src="/js/nav.js"></script>
 *
 * Also contains the logout button and shows the name of the logged-in user
 * (provided by auth.js via the "auth:ready" event).
 */

// Menu items in the order they appear in the menu.
// Only pages that actually exist are listed here, so no link ever leads to a
// 404 page. Each feature adds its own entry in the same commit that adds its
// page (e.g. "Accounts" with the accounts page).
const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/overview', label: 'Income & expenses' },
  { href: '/assets', label: 'Assets' },
  { href: '/loans', label: 'Loans' },
  { href: '/wealth', label: 'Net worth' },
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
      <li class="nav__user" id="nav-user"></li>
      <li><button type="button" id="logout-btn">Log out</button></li>
    </ul>`;

  // Open/close the burger menu on phones
  const toggle = nav.querySelector('.nav__toggle');
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('nav--open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  // Log out: the server deletes the login cookie, then go to the start page
  nav.querySelector('#logout-btn').addEventListener('click', async () => {
    try {
      await window.api('/auth/logout', { method: 'POST', redirectOn401: false });
    } catch {
      /* Go to the start page anyway – the next protected page checks again */
    }
    window.location.href = '/';
  });
}

/** Shows "Logged in as <name>" once auth.js knows the user */
function showUserName(user) {
  const slot = document.getElementById('nav-user');
  if (!slot || !user) return;
  slot.textContent = 'Logged in as ';
  const name = document.createElement('strong');
  name.textContent = user.display_name; // textContent: user input is never parsed as HTML
  slot.appendChild(name);
}

document.addEventListener('auth:ready', (event) => showUserName(event.detail));

document.addEventListener('DOMContentLoaded', renderNav);
