/**
 * auth.js
 * -------
 * Login check for every page. The page declares what it needs on <body>:
 *
 *   <body data-auth="required">  app pages: only for logged-in users.
 *                                Not logged in -> redirect to /login?next=<page>.
 *                                The page stays hidden until the check is done,
 *                                so no content flashes up for logged-out visitors.
 *   <body data-auth="guest">     login / sign-up: logged-in users are sent
 *                                straight to the dashboard.
 *   <body data-auth="optional">  landing page: works for everyone, but shows
 *                                "Dashboard" instead of "Log in" when logged in.
 *
 * When the user is known, window.currentUser is set and the event
 * "auth:ready" is fired on document (used e.g. by nav.js for the name).
 *
 * Note: this only controls what the browser shows. The real protection is on
 * the server – every API route with user data uses requireAuth.
 */
(function () {
  const mode = document.body.dataset.auth;
  if (!mode) return;

  /** Publishes the logged-in user for other scripts */
  function announceUser(user) {
    window.currentUser = user;
    document.dispatchEvent(new CustomEvent('auth:ready', { detail: user }));
  }

  async function checkRequired() {
    try {
      // api() redirects to /login?next=... itself if the answer is 401
      const { user } = await window.api('/auth/me');
      document.body.classList.add('auth-ready');
      announceUser(user);
    } catch (err) {
      if (err.status === 401) return; // redirect is already happening
      // Server not reachable etc.: show a message instead of an empty page
      document.body.classList.add('auth-ready');
      const main = document.querySelector('main');
      if (main) {
        const alert = document.createElement('div');
        alert.className = 'alert alert--error';
        alert.setAttribute('role', 'alert');
        alert.textContent = err.message; // textContent: never interpreted as HTML
        main.replaceChildren(alert);
      }
    }
  }

  async function checkGuest() {
    try {
      await window.api('/auth/me', { redirectOn401: false });
      window.location.replace('/dashboard'); // already logged in
    } catch {
      // Not logged in -> stay on the login / sign-up page
    }
  }

  async function checkOptional() {
    try {
      const { user } = await window.api('/auth/me', { redirectOn401: false });
      announceUser(user);
      // Turn the "Log in" button in the header into a dashboard link
      const headerLink = document.querySelector('[data-auth-link]');
      if (headerLink) {
        headerLink.href = '/dashboard';
        headerLink.textContent = 'Dashboard';
      }
    } catch {
      // Not logged in -> keep the page as it is
    }
  }

  if (mode === 'required') checkRequired();
  else if (mode === 'guest') checkGuest();
  else if (mode === 'optional') checkOptional();
})();
