/**
 * pages/loans.js
 * --------------
 * Loans page: lists the user's loans with remaining debt, progress, next
 * payment and schedule, and lets the user
 *   - create, edit and delete loans (with a live calculation while typing)
 *   - record and delete extra repayments
 *   - look at the repayment schedule per year or per month
 *
 * API: GET/POST /api/loans, POST /api/loans/preview, GET/PUT/DELETE /api/loans/:id,
 *      POST/DELETE /api/loans/:id/extra-payments(/:id),
 *      GET /api/assets and GET /api/accounts for the selects and the equity
 *
 * Links: /loans#loan-<id> highlights one loan, /loans?new=1 opens the form.
 * All user data is inserted with textContent (never innerHTML).
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput, setSubmitting, showApiError } =
    window.formValidation;
  const { format } = window;
  const $ = (id) => document.getElementById(id);
  const percent = new Intl.NumberFormat('en-IE', { style: 'percent', maximumFractionDigits: 1 });
  const rateFormat = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 3 });
  const TYPE_LABELS = { annuity: 'Annuity', fixed_principal: 'Fixed principal' };

  // ---------- Elements ----------
  const newButton = $('new-loan-btn');
  const formCard = $('loan-form-card');
  const form = $('loan-form');
  const fields = form.elements; // form.elements, because form.name is the form's own name
  const pageAlert = $('page-alert');
  const extraDialog = $('extra-dialog');
  const extraForm = $('extra-form');
  const deleteDialog = $('delete-dialog');

  // ---------- State ----------
  let data = null;        // response of GET /api/loans
  let assets = [];        // the user's assets (for the select and the equity)
  let accounts = [];      // the user's accounts (for the select)
  let editingId = null;   // loan being edited (null = new loan)
  let extraLoan = null;   // loan getting an extra repayment
  let deleteLoan = null;  // loan to delete after confirmation
  const schedules = new Map(); // loan id -> schedule rows (loaded when opened)
  let previewTimer = null;
  let previewId = 0;

  // ---------- Small helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function button(text, className, onClick, label) {
    const node = el('button', 'btn btn--small ' + className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    if (label) node.setAttribute('aria-label', label);
    return node;
  }

  function showPageMessage(message, type = 'success') {
    pageAlert.className = `alert alert--${type}`;
    pageAlert.textContent = message;
    pageAlert.hidden = false;
  }

  function hidePageMessage() {
    pageAlert.hidden = true;
  }

  /** Euro input -> cents; empty -> null; invalid -> NaN */
  function readEuro(input) {
    return input.value.trim() === '' ? null : format.parseEuroToCents(input.value);
  }

  /** "3,5" or "3.5" -> 3.5; empty -> NaN */
  function readNumber(input) {
    const text = input.value.trim().replace(',', '.');
    return text === '' ? NaN : Number(text);
  }

  /** 240 -> "20 years", 30 -> "2 years 6 months" */
  function termText(months) {
    const years = Math.floor(months / 12);
    const rest = months % 12;
    const parts = [];
    if (years) parts.push(years === 1 ? '1 year' : `${years} years`);
    if (rest) parts.push(rest === 1 ? '1 month' : `${rest} months`);
    return parts.join(' ') || '0 months';
  }

  /** Server field names (cents) -> form field names (euros) */
  function renameErrors(err, mapping) {
    if (!err.fieldErrors) return err;
    for (const [from, to] of Object.entries(mapping)) {
      if (err.fieldErrors[from]) {
        err.fieldErrors[to] = err.fieldErrors[from];
        delete err.fieldErrors[from];
      }
    }
    return err;
  }

  // ---------- Loan form ----------

  function fillSelects(loan) {
    fields.linked_asset_id.replaceChildren(new Option('None', ''),
      ...assets.map((asset) => new Option(`${asset.name} (${asset.group_name})`, asset.id)));
    const usable = accounts.filter((account) => !account.archived || account.id === loan?.payment_account_id);
    fields.payment_account_id.replaceChildren(new Option('None', ''),
      ...usable.map((account) => new Option(account.name, account.id)));
    fields.linked_asset_id.value = loan?.linked_asset_id ?? '';
    fields.payment_account_id.value = loan?.payment_account_id ?? '';
  }

  function updateTypeFields() {
    // An own monthly payment only exists for annuity loans
    const annuity = fields.loan_type.value === 'annuity';
    $('monthly-payment-field').hidden = !annuity;
    fields.monthly_payment.disabled = !annuity;
  }

  function openForm(loan = null) {
    hidePageMessage();
    clearErrors(form);
    form.reset();
    editingId = loan ? loan.id : null;
    fillSelects(loan);
    $('loan-form-title').textContent = loan ? 'Edit loan' : 'New loan';
    $('loan-submit').textContent = loan ? 'Save changes' : 'Create loan';
    if (loan) {
      fields.name.value = loan.name;
      fields.lender.value = loan.lender || '';
      fields.principal.value = (loan.principal_cents / 100).toFixed(2);
      fields.interest_rate_pct.value = String(loan.interest_rate_pct);
      fields.start_date.value = loan.start_date;
      fields.term_years.value = Math.floor(loan.term_months / 12);
      fields.term_extra_months.value = loan.term_months % 12;
      fields.loan_type.value = loan.loan_type;
      fields.monthly_payment.value = loan.monthly_payment_cents === null
        ? '' : (loan.monthly_payment_cents / 100).toFixed(2);
    } else {
      fields.start_date.value = format.today();
      fields.term_years.value = '';
      fields.term_extra_months.value = '0';
    }
    updateTypeFields();
    $('loan-preview').hidden = true;
    schedulePreview();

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

  /** Reads the form into the API format (cents, months) */
  function readForm() {
    const years = fields.term_years.value.trim() === '' ? 0 : Number(fields.term_years.value);
    const months = fields.term_extra_months.value.trim() === '' ? 0 : Number(fields.term_extra_months.value);
    const values = {
      name: fields.name.value.trim(),
      lender: fields.lender.value.trim(),
      principal_cents: readEuro(fields.principal),
      interest_rate_pct: readNumber(fields.interest_rate_pct),
      start_date: fields.start_date.value,
      term_months: years * 12 + months,
      loan_type: fields.loan_type.value,
      monthly_payment_cents: fields.loan_type.value === 'annuity' ? readEuro(fields.monthly_payment) : null,
      linked_asset_id: fields.linked_asset_id.value ? Number(fields.linked_asset_id.value) : null,
      payment_account_id: fields.payment_account_id.value ? Number(fields.payment_account_id.value) : null,
    };
    return { values, years, months };
  }

  /** Same rules as the server (routes/loans.js) */
  function validateLoan({ values, years, months }) {
    const errors = {};
    const nameError = validators.required(values.name, 'Please enter a name for the loan.')
      || validators.lengthBetween(values.name, 1, 60, 'The name can have at most 60 characters.');
    if (nameError) errors.name = nameError;
    if (values.lender.length > 60) errors.lender = 'The lender can have at most 60 characters.';
    if (values.principal_cents === null || !Number.isInteger(values.principal_cents)
        || values.principal_cents <= 0 || values.principal_cents > 1e12) {
      errors.principal = 'Please enter a loan amount, e.g. 200000 or 15.000,00.';
    }
    if (!Number.isFinite(values.interest_rate_pct) || values.interest_rate_pct < 0 || values.interest_rate_pct > 30) {
      errors.interest_rate_pct = 'Please enter an interest rate between 0 and 30 %.';
    }
    if (!values.start_date) errors.start_date = 'Please choose the payout date.';
    if (!Number.isInteger(years) || !Number.isInteger(months) || years < 0 || months < 0 || months > 11
        || values.term_months < 1 || values.term_months > 600) {
      errors.term_months = 'Please enter a term between 1 month and 50 years (months 0–11).';
    }
    if (values.monthly_payment_cents !== null
        && (!Number.isInteger(values.monthly_payment_cents) || values.monthly_payment_cents <= 0)) {
      errors.monthly_payment = 'Please enter a valid amount or leave the field empty.';
    }
    return errors;
  }

  // Live preview: recalculated shortly after the user stops typing
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, 350);
  }

  async function updatePreview() {
    const input = readForm();
    const errors = validateLoan({ ...input, values: { ...input.values, name: input.values.name || 'Preview' } });
    const box = $('loan-preview');
    if (Object.keys(errors).length) {
      box.hidden = true;
      return;
    }
    const id = ++previewId;
    try {
      const summary = await window.api('/loans/preview', { method: 'POST', body: input.values });
      if (id !== previewId) return; // a newer preview is on its way
      $('preview-payment').textContent = format.euro(summary.monthly_payment_cents)
        + (input.values.loan_type === 'fixed_principal' ? ' (first)' : '');
      $('preview-count').textContent = `${summary.payment_count} (${termText(summary.payment_count)})`;
      $('preview-end').textContent = summary.end_date ? format.date(summary.end_date) : '–';
      $('preview-interest').textContent = format.euro(summary.total_interest_cents);
      box.hidden = false;
    } catch {
      if (id === previewId) box.hidden = true; // e.g. payment below the interest: shown on submit
    }
  }

  form.addEventListener('input', schedulePreview);
  fields.loan_type.addEventListener('change', () => {
    updateTypeFields();
    schedulePreview();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(form);
    const input = readForm();
    const errors = validateLoan(input);
    if (Object.keys(errors).length) {
      showErrors(form, errors);
      // The term error belongs to a hidden field, so put the cursor into "years" instead
      if (errors.term_months && Object.keys(errors)[0] === 'term_months') fields.term_years.focus();
      return;
    }

    setSubmitting(form, true, 'Saving…');
    const wasEditing = editingId !== null;
    try {
      const saved = await window.api(wasEditing ? `/loans/${editingId}` : '/loans', {
        method: wasEditing ? 'PUT' : 'POST',
        body: input.values,
      });
      schedules.delete(saved.id);
      closeForm();
      await loadAll();
      showPageMessage(`"${saved.name}" was ${wasEditing ? 'updated' : 'created'}.`);
      focusLoan(saved.id);
    } catch (err) {
      showApiError(form, renameErrors(err, {
        principal_cents: 'principal', monthly_payment_cents: 'monthly_payment',
      }));
    } finally {
      setSubmitting(form, false);
    }
  });

  // ---------- Extra repayments ----------

  function openExtra(loan) {
    hidePageMessage();
    extraLoan = loan;
    clearErrors(extraForm);
    extraForm.reset();
    $('extra-title').textContent = `Extra repayment for "${loan.name}"`;
    $('extra-description').textContent = `Remaining debt today: ${format.euro(loan.summary.remaining_cents)}.`;
    extraForm.elements.date.value = format.today();
    extraForm.elements.date.min = loan.start_date;
    extraForm.elements.date.max = format.today();
    extraDialog.showModal();
    extraForm.elements.amount.focus();
  }

  extraForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(extraForm);
    const date = extraForm.elements.date.value;
    const amount = readEuro(extraForm.elements.amount);
    const errors = {};
    if (!date) errors.date = 'Please choose a date.';
    else if (date <= extraLoan.start_date) errors.date = `The date must be after the payout (${format.date(extraLoan.start_date)}).`;
    else if (date > format.today()) errors.date = 'Extra repayments can only be recorded once they are made.';
    if (amount === null || !Number.isInteger(amount) || amount <= 0) errors.amount = 'Please enter an amount greater than 0.';
    if (Object.keys(errors).length) return showErrors(extraForm, errors);

    setSubmitting(extraForm, true, 'Saving…');
    try {
      await window.api(`/loans/${extraLoan.id}/extra-payments`, {
        method: 'POST', body: { date, amount_cents: amount },
      });
      extraDialog.close();
      schedules.delete(extraLoan.id);
      await loadAll();
      showPageMessage(`Extra repayment of ${format.euro(amount)} saved.`);
      focusLoan(extraLoan.id);
    } catch (err) {
      showApiError(extraForm, renameErrors(err, { amount_cents: 'amount' }));
    } finally {
      setSubmitting(extraForm, false);
    }
  });

  async function removeExtra(loan, payment) {
    hidePageMessage();
    try {
      await window.api(`/loans/${loan.id}/extra-payments/${payment.id}`, { method: 'DELETE' });
      schedules.delete(loan.id);
      await loadAll();
      showPageMessage(`The extra repayment of ${format.date(payment.date)} was removed.`);
      focusLoan(loan.id);
    } catch (err) {
      showPageMessage(err.message, 'error');
    }
  }

  // ---------- Delete ----------

  function openDelete(loan) {
    hidePageMessage();
    deleteLoan = loan;
    $('delete-description').textContent = `"${loan.name}" and its extra repayments will be removed permanently. `
      + 'Transactions you recorded for it stay unchanged.';
    $('delete-error').hidden = true;
    deleteDialog.showModal();
  }

  $('delete-confirm').addEventListener('click', async () => {
    const confirmButton = $('delete-confirm');
    confirmButton.disabled = true;
    try {
      await window.api(`/loans/${deleteLoan.id}`, { method: 'DELETE' });
      deleteDialog.close();
      if (editingId === deleteLoan.id) closeForm();
      await loadAll();
      showPageMessage(`"${deleteLoan.name}" was deleted.`);
    } catch (err) {
      $('delete-error').textContent = err.message;
      $('delete-error').hidden = false;
    } finally {
      confirmButton.disabled = false;
    }
  });

  document.querySelectorAll('[data-close-dialog]').forEach((closeButton) => {
    closeButton.addEventListener('click', () => closeButton.closest('dialog').close());
  });

  // ---------- Schedule (per year or per month) ----------

  /** Sums the monthly rows per calendar year */
  function yearlyRows(rows) {
    const years = new Map();
    for (const row of rows) {
      const year = row.date.slice(0, 4);
      if (!years.has(year)) {
        years.set(year, { label: year, payment_cents: 0, interest_cents: 0, principal_cents: 0, extra_cents: 0 });
      }
      const sum = years.get(year);
      sum.payment_cents += row.payment_cents;
      sum.interest_cents += row.interest_cents;
      sum.principal_cents += row.principal_cents;
      sum.extra_cents += row.extra_cents;
      sum.balance_cents = row.balance_cents; // debt at the end of the year
    }
    return [...years.values()];
  }

  function renderScheduleTable(container, rows, monthly) {
    const table = el('table', 'table schedule-table');
    const head = table.createTHead().insertRow();
    for (const [text, num] of [[monthly ? 'Date' : 'Year', false], ['Payment', true], ['Interest', true],
      ['Repayment', true], ['Extra', true], ['Debt after', true]]) {
      const th = el('th', num ? 'num' : '', text);
      th.scope = 'col';
      head.append(th);
    }
    const body = table.createTBody();
    const today = format.today();
    const list = monthly
      ? rows.map((row) => ({ ...row, label: format.date(row.date), past: row.date <= today }))
      : yearlyRows(rows).map((row) => ({ ...row, past: row.label < today.slice(0, 4) }));
    for (const row of list) {
      const tr = body.insertRow();
      if (row.past) tr.className = 'schedule-table__past';
      tr.insertCell().textContent = row.label;
      for (const cents of [row.payment_cents + row.extra_cents, row.interest_cents, row.principal_cents,
        row.extra_cents, row.balance_cents]) {
        const cell = tr.insertCell();
        cell.className = 'num';
        cell.textContent = cents ? format.euro(cents) : '–';
      }
    }
    const wrap = el('div', 'table-wrap');
    wrap.append(table);
    container.replaceChildren(wrap);
  }

  /** Builds the collapsible schedule; the rows are loaded when it is opened */
  function renderSchedule(loan) {
    const details = el('details', 'loan-card__schedule');
    details.append(el('summary', null, 'Repayment schedule'));
    const controls = el('div', 'view-toggle');
    const yearsButton = button('Per year', 'btn--secondary view-switch', () => show(false));
    const monthsButton = button('Per month', 'btn--secondary view-switch', () => show(true));
    controls.append(yearsButton, monthsButton);
    const content = el('div', null);
    details.append(controls, content);
    let monthly = false;

    async function show(perMonth) {
      monthly = perMonth;
      yearsButton.setAttribute('aria-pressed', String(!perMonth));
      monthsButton.setAttribute('aria-pressed', String(perMonth));
      if (!schedules.has(loan.id)) {
        content.replaceChildren(el('p', 'muted small', 'Loading schedule…'));
        try {
          schedules.set(loan.id, (await window.api(`/loans/${loan.id}`)).schedule);
        } catch (err) {
          content.replaceChildren(el('p', 'alert alert--error', err.message));
          return;
        }
      }
      renderScheduleTable(content, schedules.get(loan.id), monthly);
    }
    details.addEventListener('toggle', () => {
      if (details.open) show(monthly);
    });
    return details;
  }

  // ---------- Rendering ----------

  /** One fact of a loan as term/value pair */
  function fact(list, term, value, className = '') {
    const wrap = el('div');
    wrap.append(el('dt', null, term));
    const dd = el('dd', className);
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    wrap.append(dd);
    list.append(wrap);
  }

  function link(href, text) {
    const a = el('a', null, text);
    a.href = href;
    return a;
  }

  function renderCard(loan) {
    const { summary } = loan;
    const card = el('article', 'card loan-card');
    card.id = `loan-${loan.id}`; // target for links like /loans#loan-2

    const head = el('div', 'account-card__head');
    head.append(el('h3', 'account-card__name', loan.name));
    const badge = summary.is_paid_off ? el('span', 'badge badge--success', 'Paid off')
      : el('span', 'badge', TYPE_LABELS[loan.loan_type]);
    head.append(badge);
    card.append(head);
    if (loan.lender) card.append(el('p', 'muted account-card__details', loan.lender));

    card.append(el('div', 'card__label', 'Remaining debt'));
    card.append(el('div', 'card__value num', format.euro(summary.remaining_cents)));

    // Progress: how much of the loan is repaid
    const progress = el('div', 'progress');
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    progress.setAttribute('aria-valuenow', String(Math.round(summary.progress_pct)));
    progress.setAttribute('aria-label', `Repaid ${percent.format(summary.progress_pct / 100)}`);
    const bar = el('div', 'progress__bar');
    bar.style.width = `${Math.min(100, summary.progress_pct)}%`;
    progress.append(bar);
    card.append(progress);
    card.append(el('p', 'muted small',
      `${percent.format(summary.progress_pct / 100)} of ${format.euro(loan.principal_cents)} repaid`
      + (loan.start_date > format.today() ? ` · paid out on ${format.date(loan.start_date)}` : '')));

    const facts = el('dl', 'facts');
    fact(facts, loan.loan_type === 'fixed_principal' ? 'First payment' : 'Monthly payment',
      format.euro(summary.monthly_payment_cents));
    fact(facts, 'Interest rate', `${rateFormat.format(loan.interest_rate_pct)} % · ${termText(loan.term_months)}`);
    fact(facts, 'Next payment', summary.next_payment
      ? `${format.date(summary.next_payment.date)} · ${format.euro(summary.next_payment.payment_cents)}` : '–');
    fact(facts, 'Last payment', summary.end_date
      ? format.date(summary.end_date) + (summary.end_date < summary.planned_end_date
        ? ` (planned ${format.date(summary.planned_end_date)})` : '') : '–');
    fact(facts, 'Interest paid / still due',
      `${format.euro(summary.interest_paid_cents)} / ${format.euro(summary.interest_remaining_cents)}`);
    if (summary.interest_saved_cents > 0) {
      fact(facts, 'Saved by extra repayments', format.euro(summary.interest_saved_cents), 'positive');
    }
    if (loan.linked_asset_id) {
      const asset = assets.find((item) => item.id === loan.linked_asset_id);
      const equity = asset ? asset.current_value_cents - summary.remaining_cents : null;
      const value = el('span');
      value.append(link(`/assets#asset-${loan.linked_asset_id}`, loan.linked_asset_name));
      if (equity !== null) value.append(` · equity ${format.euro(equity)}`);
      fact(facts, 'Financed asset', value);
    }
    if (loan.payment_account_id) {
      fact(facts, 'Paid from', link(`/accounts#account-${loan.payment_account_id}`, loan.payment_account_name));
    }
    card.append(facts);

    // Extra repayments made so far
    if (loan.extra_payments.length) {
      const list = el('ul', 'value-list');
      for (const payment of [...loan.extra_payments].reverse()) {
        const item = el('li');
        item.append(el('span', null, format.date(payment.date)),
          el('span', 'num', format.euro(payment.amount_cents)),
          button('×', 'btn--secondary value-list__delete', () => removeExtra(loan, payment),
            `Delete the extra repayment of ${format.date(payment.date)}`));
        list.append(item);
      }
      const box = el('div', 'loan-card__extras');
      box.append(el('h4', 'small', `Extra repayments (${loan.extra_payments.length})`), list);
      card.append(box);
    }

    card.append(renderSchedule(loan));

    const actions = el('div', 'card-actions');
    if (summary.is_active) {
      actions.append(button('+ Extra repayment', 'btn', () => openExtra(loan), `Extra repayment for ${loan.name}`));
    }
    actions.append(
      button('Edit', 'btn--secondary', () => openForm(loan), `Edit ${loan.name}`),
      button('Delete', 'btn--danger', () => openDelete(loan), `Delete ${loan.name}`),
    );
    card.append(actions);
    return card;
  }

  function render() {
    $('total-remaining').textContent = format.euro(data.total_remaining_cents);
    $('total-monthly').textContent = format.euro(data.total_monthly_cents);
    $('total-interest').textContent = format.euro(data.total_interest_remaining_cents);
    $('active-count').textContent = data.active_count === 1 ? '1 running loan' : `${data.active_count} running loans`;
    $('loan-list').replaceChildren(...data.loans.map(renderCard));
    $('loan-empty').hidden = data.loans.length > 0;
    $('loan-hint').hidden = data.loans.length === 0;
  }

  /** Scrolls to a loan after saving and highlights it briefly */
  function focusLoan(id) {
    const card = $(`loan-${id}`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('is-highlighted');
    setTimeout(() => card.classList.remove('is-highlighted'), 2500);
  }

  // ---------- Loading ----------

  async function loadAll() {
    let assetData;
    [data, assetData, accounts] = await Promise.all([
      window.api('/loans'), window.api('/assets'), window.api('/accounts?include_archived=true'),
    ]);
    assets = assetData.assets;
    render();
    window.highlightTarget?.(); // links like /loans#loan-2 from other pages
  }

  async function start() {
    try {
      await loadAll();
      if (new URLSearchParams(location.search).get('new') === '1') openForm();
    } catch (err) {
      if (err.status !== 401) showPageMessage(err.message, 'error');
    }
  }

  newButton.addEventListener('click', () => openForm());
  $('loan-cancel').addEventListener('click', closeForm);
  clearErrorOnInput(form);
  clearErrorOnInput(extraForm);

  if (window.currentUser) start();
  else document.addEventListener('auth:ready', start, { once: true });
})();
