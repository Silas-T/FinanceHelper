/**
 * public/js/highlight.js
 * ----------------------
 * Links like "/accounts#account-3" point at ONE element on a page. Our pages
 * build their content with JavaScript after loading, so the browser cannot
 * jump to that element by itself. Page scripts therefore call
 * window.highlightTarget() after rendering: it scrolls to the element named
 * in the URL hash and highlights it (CSS class "is-highlighted").
 *
 * It only acts once per page load, so re-rendering (e.g. after changing a
 * filter) does not jump back to the element again.
 */
(() => {
  let done = false;

  window.highlightTarget = function highlightTarget() {
    if (done || !location.hash) return;
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target || target.closest('[hidden]')) return; // not rendered (yet)
    done = true;

    target.classList.add('is-highlighted');
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // Move keyboard focus there too, without a second jump
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    // Remove the outline after a few seconds so the page looks normal again
    setTimeout(() => target.classList.remove('is-highlighted'), 4000);
  };
})();
