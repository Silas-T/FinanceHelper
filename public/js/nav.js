/**
 * nav.js
 * ------
 * Baut die gemeinsame Navigation in jede App-Seite ein, damit sie nur an
 * EINER Stelle gepflegt werden muss.
 *
 * Verwendung in einer HTML-Seite:
 *   <nav class="nav" id="app-nav"></nav>
 *   <script src="/js/nav.js"></script>
 */

// Alle Seiten der App in der Reihenfolge, in der sie im Menü erscheinen
const NAV_ITEMS = [
  { href: '/dashboard',    label: 'Übersicht' },
  { href: '/accounts',     label: 'Konten' },
  { href: '/transactions', label: 'Einnahmen & Ausgaben' },
  { href: '/analysis',     label: 'Ausgabenanalyse' },
  { href: '/assets',       label: 'Vermögenswerte' },
  { href: '/loans',        label: 'Kredite' },
  { href: '/wealth',       label: 'Vermögensentwicklung' },
  { href: '/settings',     label: 'Einstellungen' },
];

function renderNav() {
  const nav = document.getElementById('app-nav');
  if (!nav) return;

  // Aktuellen Pfad ohne ".html" ermitteln, um den aktiven Menüpunkt zu markieren
  const current = window.location.pathname.replace(/\.html$/, '');

  const links = NAV_ITEMS.map((item) => {
    const active = current === item.href ? ' aria-current="page"' : '';
    return `<li><a href="${item.href}"${active}>${item.label}</a></li>`;
  }).join('');

  nav.innerHTML = `
    <div class="nav__bar">
      <a class="nav__brand" href="/dashboard">FinanceHelper</a>
      <button class="nav__toggle" type="button" aria-expanded="false" aria-controls="nav-links">
        ☰<span class="sr-only">Menü öffnen</span>
      </button>
    </div>
    <ul class="nav__links" id="nav-links">
      ${links}
      <li class="nav__divider" role="separator"></li>
      <li><button type="button" id="logout-btn">Abmelden</button></li>
    </ul>`;

  // Burger-Menü auf dem Handy auf-/zuklappen
  const toggle = nav.querySelector('.nav__toggle');
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('nav--open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  // Abmelden: Cookie serverseitig löschen, dann zur Startseite
  nav.querySelector('#logout-btn').addEventListener('click', async () => {
    try {
      await window.api('/auth/logout', { method: 'POST', redirectOn401: false });
    } catch {
      /* Auch bei Fehler zur Startseite – lokal ist man dann ohnehin "draußen" */
    }
    window.location.href = '/';
  });
}

document.addEventListener('DOMContentLoaded', renderNav);
