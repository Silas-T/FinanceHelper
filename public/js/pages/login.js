/**
 * pages/login.js
 * --------------
 * Login form: checks the input in the browser first, then sends it to
 * POST /api/auth/login. On success the user is taken to the dashboard.
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput, setSubmitting, showApiError } =
    window.formValidation;
  const form = document.getElementById('login-form');

  /**
   * Page to open after login: the "next" parameter set by api.js, but only
   * if it is a path on this site ("/..." and not "//other-site.com").
   */
  function targetAfterLogin() {
    const next = new URLSearchParams(window.location.search).get('next');
    return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
  }

  clearErrorOnInput(form);

  form.addEventListener('submit', async (event) => {
    event.preventDefault(); // no page reload – we send the data with fetch
    clearErrors(form);

    const data = {
      email: form.email.value.trim(),
      password: form.password.value,
    };

    // 1. Client-side check (quick feedback, saves a request)
    const errors = {};
    const emailError = validators.email(data.email);
    if (emailError) errors.email = emailError;
    const passwordError = validators.required(data.password, 'Please enter your password.');
    if (passwordError) errors.password = passwordError;
    if (Object.keys(errors).length) return showErrors(form, errors);

    // 2. Send to the server
    setSubmitting(form, true, 'Logging in…');
    try {
      // redirectOn401: false – a 401 here means "wrong password", not "session expired"
      await window.api('/auth/login', { method: 'POST', body: data, redirectOn401: false });
      window.location.href = targetAfterLogin();
    } catch (err) {
      showApiError(form, err);
      form.password.value = ''; // never leave a wrong password in the field
      setSubmitting(form, false);
    }
  });
})();
