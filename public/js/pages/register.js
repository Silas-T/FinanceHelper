/**
 * pages/register.js
 * -----------------
 * Sign-up form: loads the income brackets, validates all fields in the
 * browser and sends them to POST /api/auth/register. The server checks
 * everything again (e.g. whether the email is already taken).
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput, setSubmitting, showApiError } =
    window.formValidation;
  const form = document.getElementById('register-form');

  clearErrorOnInput(form);

  /** Fills the income bracket dropdown from the server's list */
  async function loadIncomeBrackets() {
    try {
      const brackets = await window.api('/auth/income-brackets', { redirectOn401: false });
      for (const bracket of brackets) {
        form.income_bracket.add(new Option(bracket.label, bracket.value));
      }
    } catch {
      // Not critical: the field is optional, "Prefer not to say" stays available
    }
  }

  /** Same rules as the server, so most mistakes are caught before sending */
  function validate(data) {
    const errors = {};
    const nameError =
      validators.required(data.display_name, 'Please enter your name.') ||
      validators.lengthBetween(data.display_name, 2, 60, 'Please enter a name with 2 to 60 characters.');
    if (nameError) errors.display_name = nameError;

    const emailError = validators.email(data.email);
    if (emailError) errors.email = emailError;

    const passwordError = validators.password(data.password);
    if (passwordError) errors.password = passwordError;

    const confirmError =
      validators.required(data.password_confirm, 'Please repeat your password.') ||
      validators.matches(data.password_confirm, data.password, 'The passwords do not match.');
    if (confirmError) errors.password_confirm = confirmError;

    return errors;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(form);

    const data = {
      display_name: form.display_name.value.trim(),
      email: form.email.value.trim(),
      password: form.password.value,
      password_confirm: form.password_confirm.value,
      income_bracket: form.income_bracket.value,
    };

    const errors = validate(data);
    if (Object.keys(errors).length) return showErrors(form, errors);

    setSubmitting(form, true, 'Creating account…');
    try {
      await window.api('/auth/register', { method: 'POST', body: data, redirectOn401: false });
      // The server logged the new user in already
      window.location.href = '/dashboard';
    } catch (err) {
      showApiError(form, err);
      setSubmitting(form, false);
    }
  });

  loadIncomeBrackets();
})();
