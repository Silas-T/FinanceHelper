(() => {
  const { api, format, formValidation: validation } = window;
  const editor = document.querySelector('#transaction-editor');
  const form = document.querySelector('#transaction-form');
  const fields = form.elements;
  const filters = document.querySelector('#transaction-filters');
  const feedback = document.querySelector('#transaction-feedback');
  const status = document.querySelector('#transaction-status');
  const table = document.querySelector('#transaction-table');
  const heading = document.querySelector('#transaction-heading');
  const submitButton = form.querySelector('[type="submit"]');
  const dialog = document.querySelector('#delete-transaction');
  const deleteError = document.querySelector('#delete-error');
  const deleteConfirm = document.querySelector('#delete-confirm');
  const newButton = document.querySelector('#new-transaction');
  let accounts = [];
  let categories = [];
  let activeFilters;
  let loadId = 0;
  let editing = null;
  let deleting = null;
  let editorTrigger = null;
  let saving = false;

  function setOptions(select, items, placeholder, label = (item) => item.name) {
    const current = select.value;
    select.replaceChildren(new Option(placeholder, ''),
      ...items.map((item) => new Option(label(item), item.id)));
    select.value = items.some((item) => String(item.id) === current) ? current : '';
  }

  function updateCategories() {
    setOptions(fields.category_id, categories.filter((item) => item.kind === fields.kind.value), 'Choose a category');
  }

  function updateFilterCategories() {
    const kind = filters.elements.kind.value;
    const visible = categories.filter((item) => !kind || item.kind === kind);
    setOptions(filters.elements.category, visible, 'All categories',
      (item) => kind ? item.name : item.name + (item.kind === 'income' ? ' (income)' : ' (expense)'));
  }

  function announce(message, type = 'success') {
    feedback.textContent = message;
    feedback.className = 'alert section alert--' + type;
    feedback.hidden = !message;
  }

  function openEditor(entry, trigger) {
    if (saving) return;
    editing = entry;
    editorTrigger = trigger;
    form.reset();
    validation.clearErrors(form);
    const accountOptions = accounts.filter((item) => !item.archived || item.id === entry?.account_id);
    setOptions(fields.account_id, accountOptions, 'Choose an account');
    fields.kind.value = entry?.kind ?? 'expense';
    updateCategories();
    fields.account_id.value = entry?.account_id ?? '';
    fields.category_id.value = entry?.category_id ?? '';
    fields.amount.value = entry ? (entry.amount_cents / 100).toFixed(2) : '';
    fields.date.value = entry?.date ?? format.today();
    fields.description.value = entry?.description ?? '';
    heading.textContent = entry ? 'Edit transaction' : 'New transaction';
    submitButton.textContent = entry ? 'Save changes' : 'Add transaction';
    editor.hidden = false;
    newButton.setAttribute('aria-expanded', 'true');
    editor.scrollIntoView({ block: 'nearest' });
    fields.kind.focus();
  }

  function closeEditor() {
    editor.hidden = true;
    editing = null;
    newButton.setAttribute('aria-expanded', 'false');
    restoreFocus(editorTrigger);
  }

  function restoreFocus(trigger) {
    if (trigger?.isConnected && !trigger.closest('[hidden]')) trigger.focus();
    else if (!newButton.disabled) newButton.focus();
    else filters.querySelector('button').focus();
  }

  function confirmDelete(entry) {
    deleting = entry;
    deleteError.hidden = true;
    dialog.showModal();
  }

  async function deleteTransaction() {
    if (!deleting) return;
    const entry = deleting;
    deleteConfirm.disabled = true;
    try {
      await api('/transactions/' + entry.id, { method: 'DELETE' });
      dialog.close();
      if (editing?.id === entry.id) closeEditor();
      announce('Transaction deleted.');
      loadTransactions();
    } catch (error) {
      deleteError.textContent = error.message;
      deleteError.hidden = false;
    } finally {
      deleteConfirm.disabled = false;
    }
  }

  function actionCell(row, entry) {
    const cell = row.insertCell();
    const actions = document.createElement('div');
    actions.className = 'table-actions';
    for (const [label, action] of [
      ['Edit', (button) => openEditor(entry, button)],
      ['Delete', () => confirmDelete(entry)],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--secondary btn--small';
      button.textContent = label;
      button.setAttribute('aria-label', label + ' ' + (entry.description || entry.category_name || 'transaction')
        + ' on ' + format.date(entry.occurrence_date || entry.date));
      button.addEventListener('click', () => action(button));
      actions.append(button);
    }
    cell.append(actions);
  }

  function textCell(row, value, className = '') {
    const cell = row.insertCell();
    cell.className = className;
    cell.textContent = value;
    return cell;
  }

  function renderTransactions(entries) {
    const tbody = table.tBodies[0];
    const rows = document.createDocumentFragment();
    for (const entry of entries) {
      const row = document.createElement('tr');
      const income = entry.kind === 'income';
      textCell(row, format.date(entry.occurrence_date));
      textCell(row, entry.description || '—');
      const category = textCell(row, entry.category_name || 'Uncategorized');
      if (entry.category_color) {
        const dot = document.createElement('span');
        dot.className = 'category-dot';
        dot.style.backgroundColor = entry.category_color;
        dot.setAttribute('aria-hidden', 'true');
        category.prepend(dot);
      }
      textCell(row, entry.account_name);
      textCell(row, (income ? '+' : '−') + format.euro(entry.amount_cents),
        'num ' + (income ? 'positive' : 'negative'));
      actionCell(row, entry);
      rows.append(row);
    }
    tbody.replaceChildren(rows);
    table.parentElement.hidden = entries.length === 0;
    status.textContent = entries.length ? '' : 'No transactions match these filters.';
  }

  async function loadTransactions() {
    const id = ++loadId;
    status.textContent = 'Loading transactions…';
    table.parentElement.hidden = true;
    try {
      const entries = await api('/transactions?' + activeFilters);
      if (id === loadId) renderTransactions(entries);
    } catch (error) {
      if (id === loadId) {
        status.textContent = 'Transactions could not be loaded.';
        validation.showApiError(filters, error);
      }
    }
  }

  function applyFilters() {
    validation.clearErrors(filters);
    const { from, to } = filters.elements;
    if (!from.value || !to.value || from.value > to.value) {
      validation.showErrors(filters, {
        from: !from.value ? 'Choose a start date.' : '',
        to: !to.value ? 'Choose an end date.' : from.value > to.value ? 'Choose an end date on or after the start.' : '',
      });
      return;
    }
    activeFilters = new URLSearchParams();
    for (const [key, value] of new FormData(filters)) {
      if (value) activeFilters.set(key, value);
    }
    history.replaceState(null, '', location.pathname + '?' + activeFilters);
    loadTransactions();
  }

  function validateDraft(body) {
    const errors = {};
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(body.amount.trim()) || Number(body.amount.replace(',', '.')) <= 0) {
      errors.amount = 'Enter a positive amount with at most two decimal places.';
    }
    if (!body.account_id) errors.account_id = 'Choose an account.';
    if (!body.category_id) errors.category_id = 'Choose a category.';
    if (!body.date) errors.date = 'Enter a valid date.';
    return errors;
  }

  async function saveTransaction(event) {
    event.preventDefault();
    validation.clearErrors(form);
    const draft = Object.fromEntries(new FormData(form));
    const errors = validateDraft(draft);
    if (Object.keys(errors).length) {
      validation.showErrors(form, errors);
      return;
    }

    if (saving) return;
    saving = true;
    const entry = editing;
    validation.setSubmitting(form, true, 'Saving…');
    document.querySelector('#transaction-cancel').disabled = true;
    let saved = false;
    try {
      await api(entry ? '/transactions/' + entry.id : '/transactions', {
        method: entry ? 'PUT' : 'POST',
        body: draft,
      });
      saved = true;
    } catch (error) {
      validation.showApiError(form, error);
    } finally {
      validation.setSubmitting(form, false);
      document.querySelector('#transaction-cancel').disabled = false;
      saving = false;
    }
    if (saved) {
      closeEditor();
      announce(entry ? 'Transaction updated.' : 'Transaction added.');
      loadTransactions();
    }
  }

  async function initialise() {
    try {
      [accounts, categories] = await Promise.all([api('/accounts?include_archived=true'), api('/categories')]);
      const query = new URLSearchParams(location.search);
      const today = format.today();
      const fields = filters.elements;
      setOptions(fields.account, accounts, 'All accounts');
      fields.from.value = query.get('from') || today.slice(0, 7) + '-01';
      fields.to.value = query.get('to') || today;
      fields.kind.value = query.get('kind') || '';
      fields.account.value = query.get('account') || '';
      updateFilterCategories();
      fields.category.value = query.get('category') || '';
      if (!accounts.some((item) => !item.archived)) {
        announce('Add or restore an account on the Accounts page to enter a transaction.', 'error');
      } else {
        newButton.disabled = false;
      }
      filters.querySelector('button').disabled = false;
      applyFilters();
    } catch (error) {
      status.textContent = '';
      announce(error.message, 'error');
    }
  }

  newButton.addEventListener('click', () => openEditor(null, newButton));
  deleteConfirm.addEventListener('click', deleteTransaction);
  dialog.addEventListener('close', () => { deleting = null; });
  document.querySelector('#transaction-cancel').addEventListener('click', closeEditor);
  fields.kind.addEventListener('change', updateCategories);
  form.addEventListener('submit', saveTransaction);
  filters.elements.kind.addEventListener('change', updateFilterCategories);
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    applyFilters();
  });
  validation.clearErrorOnInput(form);
  validation.clearErrorOnInput(filters);
  if (window.currentUser) initialise();
  else document.addEventListener('auth:ready', initialise, { once: true });
})();
