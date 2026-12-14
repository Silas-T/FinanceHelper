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
  const dialogTitle = document.querySelector('#delete-title');
  const dialogDescription = document.querySelector('#delete-description');
  const endSeries = document.querySelector('#end-series');
  const recurrenceFields = document.querySelector('#recurrence-fields');
  const seriesEditHint = document.querySelector('#series-edit-hint');
  const historyPanel = document.querySelector('#history-panel');
  const recurringPanel = document.querySelector('#recurring-panel');
  const recurringStatus = document.querySelector('#recurring-status');
  const recurringTable = document.querySelector('#recurring-table');
  const showHistory = document.querySelector('#show-history');
  const showRecurring = document.querySelector('#show-recurring');
  const repeatUnits = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' };
  const deleteError = document.querySelector('#delete-error');
  const deleteConfirm = document.querySelector('#delete-confirm');
  const newButton = document.querySelector('#new-transaction');
  let accounts = [];
  let categories = [];
  let activeFilters;
  let loadId = 0;
  let seriesLoadId = 0;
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
    visible.push({ id: 'uncategorized', name: 'Uncategorized' });
    setOptions(filters.elements.category, visible, 'All categories',
      (item) => kind || !item.kind ? item.name : item.name + (item.kind === 'income' ? ' (income)' : ' (expense)'));
  }

  function announce(message, type = 'success') {
    feedback.textContent = message;
    feedback.className = 'alert section alert--' + type;
    feedback.hidden = !message;
  }

  function updateRecurrenceFields() {
    recurrenceFields.hidden = !fields.is_recurring.checked;
    for (const field of recurrenceFields.querySelectorAll('input, select')) {
      field.disabled = recurrenceFields.hidden;
    }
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
    fields.is_recurring.checked = entry?.is_recurring ?? false;
    fields.interval.value = entry?.interval ?? 'monthly';
    fields.interval_count.value = entry?.interval_count ?? '1';
    fields.end_date.value = entry?.end_date ?? '';
    seriesEditHint.hidden = !entry?.is_recurring;
    updateRecurrenceFields();
    heading.textContent = entry?.is_recurring ? 'Edit series' : entry ? 'Edit transaction' : 'New transaction';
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
    dialogTitle.textContent = entry.is_recurring ? 'Remove recurring payment?' : 'Delete transaction?';
    dialogDescription.textContent = entry.is_recurring
      ? 'End the series from today to keep past payments, or delete all payments in the series.'
      : 'This will permanently remove the transaction.';
    endSeries.hidden = !entry.is_recurring || (entry.end_date !== null && entry.end_date < format.today());
    deleteConfirm.textContent = entry.is_recurring ? 'Delete whole series' : 'Delete';
    dialog.showModal();
  }

  async function removeTransaction(endOnly) {
    if (!deleting) return;
    const entry = deleting;
    const buttons = [...dialog.querySelectorAll('button')];
    buttons.forEach((button) => { button.disabled = true; });
    deleteError.hidden = true;
    try {
      await api('/transactions/' + entry.id + (endOnly ? '/end' : ''), {
        method: endOnly ? 'PATCH' : 'DELETE',
      });
      dialog.close();
      if (editing?.id === entry.id) closeEditor();
      announce(endOnly ? 'Series ended from today.' : entry.is_recurring ? 'Series deleted.' : 'Transaction deleted.');
      refreshView();
    } catch (error) {
      deleteError.textContent = error.message;
      deleteError.hidden = false;
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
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
      // Target for links like #transaction-12-2026-12-01 (one row per occurrence)
      row.id = 'transaction-' + entry.id + '-' + entry.occurrence_date;
      const income = entry.kind === 'income';
      textCell(row, format.date(entry.occurrence_date));
      const description = textCell(row, entry.description || '—');
      if (entry.is_recurring) {
        const marker = document.createElement('span');
        marker.className = 'badge recurring-badge';
        marker.textContent = 'Recurring';
        description.append(marker);
      }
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
    window.highlightTarget?.();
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

  function renderRecurring(entries) {
    const rows = document.createDocumentFragment();
    for (const entry of entries) {
      const row = document.createElement('tr');
      row.id = 'recurring-' + entry.id; // target for links like #recurring-12
      const name = textCell(row, entry.description || entry.category_name || 'Uncategorized');
      const account = document.createElement('div');
      account.className = 'muted small';
      account.textContent = entry.account_name;
      name.append(account);
      const unit = repeatUnits[entry.interval];
      const count = entry.interval_count;
      textCell(row, count === 1 ? 'Every ' + unit : 'Every ' + count + ' ' + unit + 's');
      textCell(row, entry.next_due_date ? format.date(entry.next_due_date) : 'Ended');
      const income = entry.kind === 'income';
      textCell(row, entry.next_due_date ? (income ? '+' : '−') + format.euro(entry.monthly_amount_cents) : '—',
        'num ' + (income ? 'positive' : 'negative'));
      actionCell(row, entry);
      rows.append(row);
    }
    recurringTable.tBodies[0].replaceChildren(rows);
    recurringTable.parentElement.hidden = entries.length === 0;
    recurringStatus.textContent = entries.length ? '' : 'No recurring payments yet.';
    window.highlightTarget?.();
  }

  async function loadRecurring() {
    const id = ++seriesLoadId;
    recurringStatus.textContent = 'Loading recurring payments…';
    recurringTable.parentElement.hidden = true;
    try {
      const entries = await api('/transactions/recurring');
      if (id === seriesLoadId) renderRecurring(entries);
    } catch (error) {
      if (id === seriesLoadId) recurringStatus.textContent = error.message;
    }
  }

  function refreshView() {
    if (recurringPanel.hidden) {
      if (activeFilters) loadTransactions();
    } else {
      loadRecurring();
    }
  }

  function switchView(recurring) {
    recurringPanel.hidden = !recurring;
    historyPanel.hidden = recurring;
    showHistory.setAttribute('aria-pressed', String(!recurring));
    showRecurring.setAttribute('aria-pressed', String(recurring));
    refreshView();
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
    // Keep the #hash so a linked row can still be highlighted after loading
    history.replaceState(null, '', location.pathname + '?' + activeFilters + location.hash);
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
    if (body.is_recurring) {
      if (!/^[1-9]\d*$/.test(body.interval_count)) errors.interval_count = 'Enter a positive whole number.';
      const retainedSingleDate = editing?.date === body.date && editing?.end_date === body.end_date;
      if (body.end_date && body.end_date <= body.date && !retainedSingleDate) {
        errors.end_date = 'The end date must be after the start date.';
      }
    }
    return errors;
  }

  async function saveTransaction(event) {
    event.preventDefault();
    validation.clearErrors(form);
    const draft = Object.fromEntries(new FormData(form));
    draft.is_recurring = fields.is_recurring.checked;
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
      refreshView();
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
      // Links from the dashboard: "?view=recurring" opens the recurring payments,
      // "?new=1" opens the form for a new transaction.
      if (query.get('view') === 'recurring') switchView(true);
      if (query.get('new') === '1' && !newButton.disabled) openEditor(null, newButton);
    } catch (error) {
      status.textContent = '';
      announce(error.message, 'error');
    }
  }

  newButton.addEventListener('click', () => openEditor(null, newButton));
  deleteConfirm.addEventListener('click', () => removeTransaction(false));
  endSeries.addEventListener('click', () => removeTransaction(true));
  dialog.addEventListener('cancel', (event) => {
    if (deleteConfirm.disabled) event.preventDefault();
  });
  fields.is_recurring.addEventListener('change', updateRecurrenceFields);
  showHistory.addEventListener('click', () => switchView(false));
  showRecurring.addEventListener('click', () => switchView(true));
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
