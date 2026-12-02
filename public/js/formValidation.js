/**
 * formValidation.js
 * -----------------
 * Shared helpers for all forms of the app:
 *   - validators: small check functions that return an error message or ''
 *   - showErrors(): shows messages below the matching fields
 *   - clearErrors(): removes all messages from a form
 *   - showAlert(): shows a general message above the form
 *
 * Expected HTML structure of one field:
 *   <div class="form__field">
 *     <label for="email">Email</label>
 *     <input id="email" name="email" aria-describedby="email-error">
 *     <div class="form__error" id="email-error"></div>
 *   </div>
 *
 * The same field names are used by the API, so server errors
 * ({ errors: { email: "..." } }) can be shown with showErrors() as well.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Each validator returns '' if the value is fine, otherwise an error message */
const validators = {
  required(value, message = 'This field is required.') {
    return String(value ?? '').trim() === '' ? message : '';
  },
  lengthBetween(value, min, max, message) {
    const length = String(value ?? '').trim().length;
    return length < min || length > max ? message : '';
  },
  email(value) {
    const email = String(value ?? '').trim();
    if (email === '') return 'Please enter your email address.';
    return EMAIL_PATTERN.test(email) ? '' : 'Please enter a valid email address.';
  },
  // Same rule as on the server: min. 8 characters and at least one digit
  password(value) {
    if (!value) return 'Please enter a password.';
    if (value.length < 8 || !/\d/.test(value)) {
      return 'The password needs at least 8 characters and one digit.';
    }
    return value.length > 72 ? 'The password can have at most 72 characters.' : '';
  },
  matches(value, otherValue, message = 'The values do not match.') {
    return value === otherValue ? '' : message;
  },
};

/** Finds the wrapper .form__field of the input with the given name */
function findField(form, name) {
  const input = form.elements.namedItem(name);
  return input ? input.closest('.form__field') : null;
}

/** Shows one error message below its field and marks the input as invalid */
function setFieldError(form, name, message) {
  const field = findField(form, name);
  if (!field) return false;
  const input = form.elements.namedItem(name);
  const errorBox = field.querySelector('.form__error');
  field.classList.toggle('form__field--error', Boolean(message));
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  if (errorBox) errorBox.textContent = message || '';
  return true;
}

/**
 * Shows several errors at once: { fieldName: "message" }.
 * Errors for unknown fields are shown in the alert box instead,
 * so no message is ever lost. Focuses the first invalid field.
 */
function showErrors(form, errors) {
  const leftover = [];
  for (const [name, message] of Object.entries(errors)) {
    if (message && !setFieldError(form, name, message)) leftover.push(message);
  }
  if (leftover.length) showAlert(form, leftover.join(' '));
  const firstInvalid = form.querySelector('[aria-invalid="true"]');
  if (firstInvalid) firstInvalid.focus();
}

/** Removes all field errors and hides the alert box */
function clearErrors(form) {
  form.querySelectorAll('.form__field').forEach((field) => {
    field.classList.remove('form__field--error');
    const errorBox = field.querySelector('.form__error');
    if (errorBox) errorBox.textContent = '';
  });
  form.querySelectorAll('[aria-invalid]').forEach((input) => input.setAttribute('aria-invalid', 'false'));
  const alert = form.querySelector('[data-form-alert]');
  if (alert) alert.hidden = true;
}

/** Shows a general message (e.g. "Email or password is incorrect.") above the form */
function showAlert(form, message, type = 'error') {
  const alert = form.querySelector('[data-form-alert]');
  if (!alert) return;
  alert.className = `alert alert--${type}`;
  alert.textContent = message;
  alert.hidden = false;
}

/**
 * Removes the error of a field as soon as the user changes it,
 * so old messages do not stay visible while typing.
 */
function clearErrorOnInput(form) {
  form.addEventListener('input', (event) => {
    if (event.target.name) setFieldError(form, event.target.name, '');
  });
}

/** Disables the submit button while a request runs and shows a loading text */
function setSubmitting(form, isSubmitting, loadingText = 'Please wait…') {
  const button = form.querySelector('[type="submit"]');
  if (!button) return;
  if (isSubmitting) {
    button.dataset.originalText = button.textContent;
    button.textContent = loadingText;
  } else if (button.dataset.originalText) {
    button.textContent = button.dataset.originalText;
  }
  button.disabled = isSubmitting;
}

/**
 * Handles an error thrown by api(): field errors go below the fields,
 * everything else into the alert box.
 */
function showApiError(form, err) {
  if (err && err.fieldErrors && Object.keys(err.fieldErrors).length) {
    showErrors(form, err.fieldErrors);
  } else {
    showAlert(form, (err && err.message) || 'Something went wrong. Please try again.');
  }
}

window.formValidation = {
  validators,
  showErrors,
  clearErrors,
  showAlert,
  clearErrorOnInput,
  setSubmitting,
  showApiError,
};
