/**
 * pages/accounts.js
 * -----------------
 * Accounts page: lists the user's bank accounts with their balance and lets
 * the user create, edit, archive, restore and delete accounts.
 *
 * API: GET/POST /api/accounts, PUT/PATCH/DELETE /api/accounts/:id,
 *      GET /api/accounts/types
 *
 * All user data is inserted with textContent (never innerHTML), so names
 * like "<b>Test</b>" are shown as text and can never run as code.
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput, setSubmitting, showApiError } =
    window.formValidation;

  // ---------- Elements ----------
  const newButton = document.getElementById('new-account-btn');
  const formCard = document.getElementById('account-form-card');
  const formTitle = document.getElementById('account-form-title');
  const form = document.getElementById('account-form');
  // Inputs by name. form.elements is used because form.name would return the
  // <form>'s own name attribute instead of the "name" input.
  const fields = form.elements;
  const submitButton = document.getElementById('account-submit');
  const cancelButton = document.getElementById('account-cancel');
  const list = document.getElementById('account-list');
  const emptyText = document.getElementById('account-empty');
  const archivedSection = document.getElementById('archived-section');
  const archivedList = document.getElementById('archived-list');
  const archivedCount = document.getElementById('archived-count');
  const totalBalance = document.getElementById('total-balance');
  const accountCount = document.getElementById('account-count');
  const pageAlert = document.getElementById('page-alert');

  // ---------- State ----------
  let accounts = [];        // all accounts incl. archived, as returned by the API
  let typeLabels = {};      // e.g. { checking: "Checking account" }
  let editingId = null;     // id of the account being edited, null = creating a new one

  // ---------- Small helpers ----------

  /** Creates an element with optional class and text (text is always safe) */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /** Shows a short message above the list (success or error) */
  function showPageMessage(message, type = 'success') {
    pageAlert.className = `alert alert--${type}`;
    pageAlert.textContent = message;
    pageAlert.hidden = false;
  }

  function hidePageMessage() {
    pageAlert.hidden = true;
  }

  /** Cents -> text for the input field, e.g. 150000 -> "1,500.00" */
  function centsToInput(cents) {
    return window.format.euroInput(cents);
  }

  // ---------- Form: open / close ----------

  function openForm(account = null) {
    hidePageMessage();
    clearErrors(form);
    form.reset();
    editingId = account ? account.id : null;

    if (account) {
      formTitle.textContent = 'Edit account';
      submitButton.textContent = 'Save changes';
      fields.name.value = account.name;
      fields.type.value = account.type;
      fields.bank_name.value = account.bank_name || '';
      fields.iban_last4.value = account.iban_last4 || '';
      fields.opening_balance.value = centsToInput(account.opening_balance_cents);
      fields.opening_date.value = account.opening_date;
    } else {
      formTitle.textContent = 'New account';
      submitButton.textContent = 'Create account';
      fields.opening_balance.value = '0.00';
      fields.opening_date.value = window.format.today();
    }

    formCard.hidden = false;
    newButton.hidden = true;
    formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    fields.name.focus({ preventScroll: true });
  }

  function closeForm() {
    formCard.hidden = true;
    newButton.hidden = false;
    editingId = null;
  }

  // ---------- Form: validate and send ----------

  /** Reads the form; amounts are converted from euros to cents */
  function readForm() {
    return {
      name: fields.name.value.trim(),
      type: fields.type.value,
      bank_name: fields.bank_name.value.trim(),
      iban_last4: fields.iban_last4.value.trim(),
      opening_balance_cents: window.format.parseEuroToCents(fields.opening_balance.value),
      opening_date: fields.opening_date.value,
    };
  }

  /** Same rules as the server (routes/accounts.js) */
  function validate(data) {
    const errors = {};
    const nameError =
      validators.required(data.name, 'Please enter a name for the account.') ||
      validators.lengthBetween(data.name, 1, 50, 'The name can have at most 50 characters.');
    if (nameError) errors.name = nameError;

    if (!data.type) errors.type = 'Please choose an account type.';
    if (data.bank_name.length > 60) errors.bank_name = 'The bank name can have at most 60 characters.';
    if (data.iban_last4 && !/^\d{4}$/.test(data.iban_last4)) {
      errors.iban_last4 = 'Please enter exactly 4 digits.';
    }

    if (fields.opening_balance.value.trim() === '') {
      errors.opening_balance = 'Please enter the balance (0 is fine).';
    } else if (Number.isNaN(data.opening_balance_cents) || Math.abs(data.opening_balance_cents) > 1e12) {
      errors.opening_balance = 'Please enter a valid amount, e.g. 1500.00 or -250,50.';
    }

    if (!data.opening_date) {
      errors.opening_date = 'Please choose a start date.';
    } else if (data.opening_date > window.format.today()) {
      errors.opening_date = 'The start date cannot be in the future.';
    }
    return errors;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(form);

    const data = readForm();
    const errors = validate(data);
    if (Object.keys(errors).length) return showErrors(form, errors);

    setSubmitting(form, true, 'Saving…');
    try {
      if (editingId) {
        await window.api(`/accounts/${editingId}`, { method: 'PUT', body: data });
        showPageMessage(`"${data.name}" was updated.`);
      } else {
        await window.api('/accounts', { method: 'POST', body: data });
        showPageMessage(`"${data.name}" was created.`);
      }
      closeForm();
      await loadAccounts();
      // "/accounts?new=1" (e.g. from the dashboard) opens the form right away
      if (new URLSearchParams(location.search).get('new') === '1') openForm();
    } catch (err) {
      // The server uses "opening_balance_cents"; the form field is "opening_balance"
      if (err.fieldErrors && err.fieldErrors.opening_balance_cents) {
        err.fieldErrors.opening_balance = err.fieldErrors.opening_balance_cents;
        delete err.fieldErrors.opening_balance_cents;
      }
      showApiError(form, err);
    } finally {
      setSubmitting(form, false);
    }
  });

  newButton.addEventListener('click', () => openForm());
  cancelButton.addEventListener('click', closeForm);
  clearErrorOnInput(form);

  // ---------- Actions on a card ----------

  async function setArchived(account, archived) {
    hidePageMessage();
    try {
      await window.api(`/accounts/${account.id}`, { method: 'PATCH', body: { archived } });
      showPageMessage(archived ? `"${account.name}" was archived.` : `"${account.name}" was restored.`);
      await loadAccounts();
    } catch (err) {
      showPageMessage(err.message, 'error');
    }
  }

  async function deleteAccount(account) {
    hidePageMessage();
    if (!window.confirm(`Delete the account "${account.name}"? This cannot be undone.`)) return;
    try {
      await window.api(`/accounts/${account.id}`, { method: 'DELETE' });
      showPageMessage(`"${account.name}" was deleted.`);
      if (editingId === account.id) closeForm();
      await loadAccounts();
    } catch (err) {
      showPageMessage(err.message, 'error');
    }
  }

  // ---------- Rendering ----------

  /** Builds one account card */
  function renderCard(account) {
    const card = el('article', 'card account-card' + (account.archived ? ' account-card--archived' : ''));
    card.id = `account-${account.id}`; // target for links like /accounts#account-3 (dashboard)

    const head = el('div', 'account-card__head');
    head.append(el('h3', 'account-card__name', account.name));
    head.append(el('span', 'badge', typeLabels[account.type] || account.type));
    card.append(head);

    // "Sparkasse · •••• 1234" (only the parts that exist)
    const details = [account.bank_name, account.iban_last4 ? `•••• ${account.iban_last4}` : null]
      .filter(Boolean)
      .join(' · ');
    if (details) card.append(el('p', 'muted account-card__details', details));

    const balance = el(
      'div',
      'card__value num' + (account.balance_cents < 0 ? ' negative' : ''),
      window.format.euro(account.balance_cents)
    );
    balance.setAttribute('aria-label', `Current balance ${window.format.euro(account.balance_cents)}`);
    card.append(balance);

    card.append(
      el(
        'p',
        'muted small',
        `Since ${window.format.date(account.opening_date)} · start ${window.format.euro(account.opening_balance_cents)}` +
          (account.transaction_count ? ` · ${account.transaction_count} transactions` : '')
      )
    );

    // Buttons: active accounts can be edited/archived, archived ones restored.
    // Delete is only offered without transactions (the server checks this too).
    const actions = el('div', 'card-actions');
    if (!account.archived) {
      const edit = el('button', 'btn btn--secondary btn--small', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', () => openForm(account));
      actions.append(edit);

      const archive = el('button', 'btn btn--secondary btn--small', 'Archive');
      archive.type = 'button';
      archive.addEventListener('click', () => setArchived(account, true));
      actions.append(archive);
    } else {
      const restore = el('button', 'btn btn--secondary btn--small', 'Restore');
      restore.type = 'button';
      restore.addEventListener('click', () => setArchived(account, false));
      actions.append(restore);
    }
    if (account.transaction_count === 0) {
      const remove = el('button', 'btn btn--danger btn--small', 'Delete');
      remove.type = 'button';
      remove.addEventListener('click', () => deleteAccount(account));
      actions.append(remove);
    }
    // Screen readers: say which account a button belongs to
    actions.querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-label', `${button.textContent} ${account.name}`);
    });
    card.append(actions);
    return card;
  }

  function render() {
    const active = accounts.filter((a) => !a.archived);
    const archived = accounts.filter((a) => a.archived);

    list.replaceChildren(...active.map(renderCard));
    emptyText.hidden = active.length > 0;

    archivedList.replaceChildren(...archived.map(renderCard));
    archivedCount.textContent = archived.length;
    archivedSection.hidden = archived.length === 0;

    const total = active.reduce((sum, a) => sum + a.balance_cents, 0);
    totalBalance.textContent = window.format.euro(total);
    totalBalance.classList.toggle('negative', total < 0);
    accountCount.textContent = active.length;

    // Coming from a link like /accounts#account-3: scroll to that card.
    // Archived cards sit in a closed <details>, so open it first if needed.
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target && archivedList.contains(target)) target.closest('details')?.setAttribute('open', '');
    window.highlightTarget?.();
  }

  // ---------- Loading ----------

  async function loadAccounts() {
    accounts = await window.api('/accounts?include_archived=true');
    render();
  }

  async function loadTypes() {
    const types = await window.api('/accounts/types');
    typeLabels = Object.fromEntries(types.map((t) => [t.value, t.label]));
    for (const type of types) fields.type.add(new Option(type.label, type.value));
  }

  async function start() {
    try {
      await loadTypes();
      await loadAccounts();
    } catch (err) {
      if (err.status !== 401) showPageMessage(err.message, 'error');
    }
  }

  // Start once auth.js has confirmed the login (or right away if it already has)
  if (window.currentUser) start();
  else document.addEventListener('auth:ready', start, { once: true });
})();
