/**
 * pages/assets.js
 * ---------------
 * Assets page: lists the user's assets grouped by asset group with their
 * current value, gain/loss and value history, and lets the user
 *   - create, edit and delete assets
 *   - record a new value ("Update value") or delete a recorded value
 *   - create, edit and delete own asset groups
 *
 * API: GET/POST /api/assets, PUT/DELETE /api/assets/:id,
 *      POST /api/assets/:id/valuations, DELETE /api/assets/:id/valuations/:id,
 *      GET/POST /api/asset-groups, PUT/DELETE /api/asset-groups/:id
 *
 * Links: /assets#asset-<id> highlights one asset card, /assets#group-<id>
 * jumps to a group, /assets?new=1 opens the form for a new asset.
 * All user data is inserted with textContent (never innerHTML).
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput, setSubmitting, showApiError } =
    window.formValidation;
  const { format } = window;
  const $ = (id) => document.getElementById(id);
  const percent = new Intl.NumberFormat('en-IE', {
    style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero',
  });
  const returnFormat = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 2 });

  // ---------- Elements ----------
  const newButton = $('new-asset-btn');
  const formCard = $('asset-form-card');
  const form = $('asset-form');
  const fields = form.elements; // form.elements, because form.name is the form's own name
  const pageAlert = $('page-alert');
  const valuationDialog = $('valuation-dialog');
  const valuationForm = $('valuation-form');
  const groupDialog = $('group-dialog');
  const groupForm = $('group-form');
  const deleteDialog = $('delete-dialog');

  // ---------- State ----------
  let data = null;          // response of GET /api/assets
  let groups = [];          // response of GET /api/asset-groups
  let editingId = null;     // asset being edited (null = new asset)
  let valuationAsset = null; // asset whose value is being updated
  let editingGroupId = null; // own group being edited (null = new group)
  let deleteAction = null;  // function that runs when deletion is confirmed

  // ---------- Small helpers ----------

  /** Creates an element with optional class and text (text is always safe) */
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

  /** "+€6,500.00 (+21.7 %)" or "−€300.00 (−5 %)" */
  function gainText(cents, pct) {
    const sign = cents > 0 ? '+' : cents < 0 ? '−' : '';
    const amount = sign + format.euro(Math.abs(cents));
    return pct === null ? amount : `${amount} (${percent.format(pct / 100)})`;
  }

  function gainClass(cents) {
    return cents > 0 ? 'positive' : cents < 0 ? 'negative' : '';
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

  /** Checks a euro input: empty -> null, invalid -> NaN, else cents */
  function readEuro(input) {
    return input.value.trim() === '' ? null : format.parseEuroToCents(input.value);
  }

  function isValidAmount(cents) {
    return Number.isInteger(cents) && cents >= 0 && cents <= 1e12;
  }

  // ---------- Asset form ----------

  function fillGroupOptions(selectedId) {
    const select = fields.group_id;
    select.replaceChildren(new Option('Please choose…', ''),
      ...groups.map((group) => new Option(group.name + (group.is_default ? '' : ' (own)'), group.id)));
    select.value = selectedId ? String(selectedId) : '';
  }

  function openForm(asset = null) {
    hidePageMessage();
    clearErrors(form);
    form.reset();
    editingId = asset ? asset.id : null;
    fillGroupOptions(asset?.group_id);

    $('asset-form-title').textContent = asset ? 'Edit asset' : 'New asset';
    $('asset-submit').textContent = asset ? 'Save changes' : 'Create asset';
    // The current value is only asked for new assets; later via "Update value"
    $('current-value-field').hidden = Boolean(asset);
    fields.current_value.disabled = Boolean(asset);
    if (asset) {
      fields.name.value = asset.name;
      fields.purchase_date.value = asset.purchase_date;
      fields.purchase_price.value = (asset.purchase_price_cents / 100).toFixed(2);
      fields.notes.value = asset.notes || '';
    } else {
      fields.purchase_date.value = format.today();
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

  /** Same rules as the server (routes/assets.js) */
  function validateAsset(values) {
    const errors = {};
    const nameError = validators.required(values.name, 'Please enter a name.')
      || validators.lengthBetween(values.name, 1, 60, 'The name can have at most 60 characters.');
    if (nameError) errors.name = nameError;
    if (!values.group_id) errors.group_id = 'Please choose a group.';
    if (!values.purchase_date) errors.purchase_date = 'Please choose the purchase date.';
    else if (values.purchase_date > format.today()) errors.purchase_date = 'The purchase date cannot be in the future.';
    if (values.purchase_price_cents === null) errors.purchase_price = 'Please enter the price (0 is fine).';
    else if (!isValidAmount(values.purchase_price_cents)) errors.purchase_price = 'Please enter a valid amount, e.g. 250000 or 1.299,90.';
    if (values.current_value_cents !== undefined && values.current_value_cents !== null
        && !isValidAmount(values.current_value_cents)) {
      errors.current_value = 'Please enter a valid amount or leave the field empty.';
    }
    if (values.notes.length > 500) errors.notes = 'Notes can have at most 500 characters.';
    return errors;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(form);
    const values = {
      name: fields.name.value.trim(),
      group_id: Number(fields.group_id.value) || null,
      purchase_date: fields.purchase_date.value,
      purchase_price_cents: readEuro(fields.purchase_price),
      notes: fields.notes.value.trim(),
    };
    if (!editingId) values.current_value_cents = readEuro(fields.current_value);
    const errors = validateAsset(values);
    if (Object.keys(errors).length) return showErrors(form, errors);

    setSubmitting(form, true, 'Saving…');
    const wasEditing = editingId !== null;
    try {
      const saved = await window.api(wasEditing ? `/assets/${editingId}` : '/assets', {
        method: wasEditing ? 'PUT' : 'POST',
        body: values,
      });
      closeForm();
      await loadAll();
      showPageMessage(`"${saved.name}" was ${wasEditing ? 'updated' : 'created'}.`);
      focusAsset(saved.id);
    } catch (err) {
      showApiError(form, renameErrors(err, {
        purchase_price_cents: 'purchase_price', current_value_cents: 'current_value',
      }));
    } finally {
      setSubmitting(form, false);
    }
  });

  // ---------- Update value (dialog) ----------

  function openValuation(asset) {
    hidePageMessage();
    valuationAsset = asset;
    clearErrors(valuationForm);
    valuationForm.reset();
    $('valuation-title').textContent = `Update value of "${asset.name}"`;
    valuationForm.elements.date.value = format.today();
    valuationForm.elements.date.min = asset.purchase_date;
    valuationForm.elements.value.value = (asset.current_value_cents / 100).toFixed(2);
    valuationDialog.showModal();
    valuationForm.elements.value.select();
  }

  valuationForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(valuationForm);
    const date = valuationForm.elements.date.value;
    const valueCents = readEuro(valuationForm.elements.value);
    const errors = {};
    if (!date) errors.date = 'Please choose a date.';
    else if (date > format.today()) errors.date = 'The date cannot be in the future.';
    else if (date < valuationAsset.purchase_date) {
      errors.date = `The date cannot be before the purchase (${format.date(valuationAsset.purchase_date)}).`;
    }
    if (valueCents === null || !isValidAmount(valueCents)) errors.value = 'Please enter a value of 0 or more.';
    if (Object.keys(errors).length) return showErrors(valuationForm, errors);

    setSubmitting(valuationForm, true, 'Saving…');
    try {
      await window.api(`/assets/${valuationAsset.id}/valuations`, {
        method: 'POST',
        body: { date, value_cents: valueCents },
      });
      valuationDialog.close();
      await loadAll();
      showPageMessage(`New value of "${valuationAsset.name}" saved.`);
      focusAsset(valuationAsset.id);
    } catch (err) {
      showApiError(valuationForm, renameErrors(err, { value_cents: 'value' }));
    } finally {
      setSubmitting(valuationForm, false);
    }
  });

  async function deleteValuation(asset, valuation) {
    hidePageMessage();
    try {
      await window.api(`/assets/${asset.id}/valuations/${valuation.id}`, { method: 'DELETE' });
      await loadAll();
      showPageMessage(`The value of ${format.date(valuation.date)} was removed.`);
      focusAsset(asset.id, true);
    } catch (err) {
      showPageMessage(err.message, 'error');
    }
  }

  // ---------- Asset groups (dialog + table) ----------

  function openGroupDialog(group = null) {
    editingGroupId = group ? group.id : null;
    clearErrors(groupForm);
    groupForm.reset();
    $('group-dialog-title').textContent = group ? 'Edit asset group' : 'New asset group';
    $('group-submit').textContent = group ? 'Save changes' : 'Create group';
    if (group) {
      groupForm.elements.name.value = group.name;
      groupForm.elements.color.value = group.color;
      groupForm.elements.expected_return_pct.value = String(group.expected_return_pct);
    }
    groupDialog.showModal();
    groupForm.elements.name.focus();
  }

  groupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors(groupForm);
    const values = {
      name: groupForm.elements.name.value.trim(),
      color: groupForm.elements.color.value,
      expected_return_pct: Number(groupForm.elements.expected_return_pct.value.trim().replace(',', '.')),
    };
    const errors = {};
    const nameError = validators.lengthBetween(values.name, 2, 40, 'Please enter a name with 2 to 40 characters.');
    if (nameError) errors.name = nameError;
    if (groupForm.elements.expected_return_pct.value.trim() === '' || !Number.isFinite(values.expected_return_pct)
        || values.expected_return_pct < -50 || values.expected_return_pct > 50) {
      errors.expected_return_pct = 'Please enter a yearly return between −50 and 50 %.';
    }
    if (Object.keys(errors).length) return showErrors(groupForm, errors);

    setSubmitting(groupForm, true, 'Saving…');
    try {
      const saved = await window.api(editingGroupId ? `/asset-groups/${editingGroupId}` : '/asset-groups', {
        method: editingGroupId ? 'PUT' : 'POST',
        body: values,
      });
      groupDialog.close();
      // Keep what the user already typed into the asset form
      const selected = formCard.hidden ? null : (editingGroupId ? fields.group_id.value : saved.id);
      await loadAll();
      if (!formCard.hidden) fillGroupOptions(selected);
      showPageMessage(`Group "${saved.name}" was saved.`);
    } catch (err) {
      showApiError(groupForm, err);
    } finally {
      setSubmitting(groupForm, false);
    }
  });

  function renderGroupTable() {
    $('group-count').textContent = groups.length;
    const rows = groups.map((group) => {
      const row = document.createElement('tr');
      const name = row.insertCell();
      const dot = el('span', 'category-dot');
      dot.style.backgroundColor = group.color;
      dot.setAttribute('aria-hidden', 'true');
      name.append(dot, group.name);
      if (group.is_default) name.append(' ', el('span', 'badge', 'Default'));
      const ret = row.insertCell();
      ret.className = 'num';
      ret.textContent = returnFormat.format(group.expected_return_pct) + ' %';
      const count = row.insertCell();
      count.className = 'num';
      count.textContent = group.asset_count;
      const actions = row.insertCell();
      if (!group.is_default) {
        const wrap = el('div', 'table-actions');
        wrap.append(
          button('Edit', 'btn--secondary', () => openGroupDialog(group), `Edit group ${group.name}`),
          button('Delete', 'btn--secondary', () => confirmDelete({
            title: 'Delete asset group?',
            text: `"${group.name}" will be removed. Groups that still contain assets cannot be deleted.`,
            run: async () => {
              await window.api(`/asset-groups/${group.id}`, { method: 'DELETE' });
              showPageMessage(`Group "${group.name}" was deleted.`);
            },
          }), `Delete group ${group.name}`),
        );
        actions.append(wrap);
      }
      return row;
    });
    $('group-table').tBodies[0].replaceChildren(...rows);
  }

  // ---------- Delete (dialog) ----------

  /** Opens the confirmation dialog; `run` is called when the user confirms. */
  function confirmDelete({ title, text, run }) {
    hidePageMessage();
    $('delete-title').textContent = title;
    $('delete-description').textContent = text;
    $('delete-error').hidden = true;
    deleteAction = run;
    deleteDialog.showModal();
  }

  $('delete-confirm').addEventListener('click', async () => {
    const confirmButton = $('delete-confirm');
    confirmButton.disabled = true;
    try {
      await deleteAction();
      deleteDialog.close();
      await loadAll();
    } catch (err) {
      $('delete-error').textContent = err.message;
      $('delete-error').hidden = false;
    } finally {
      confirmButton.disabled = false;
    }
  });

  // Every "Cancel" button closes the dialog it is in
  document.querySelectorAll('[data-close-dialog]').forEach((closeButton) => {
    closeButton.addEventListener('click', () => closeButton.closest('dialog').close());
  });

  // ---------- Rendering ----------

  /** One asset card with value, gain, sparkline, history and actions */
  function renderCard(asset) {
    const card = el('article', 'card asset-card');
    card.id = `asset-${asset.id}`; // target for links like /assets#asset-3

    const head = el('div', 'account-card__head');
    head.append(el('h3', 'account-card__name', asset.name));
    card.append(head);

    const value = el('div', 'card__value num', format.euro(asset.current_value_cents));
    value.setAttribute('aria-label', `Current value ${format.euro(asset.current_value_cents)}`);
    card.append(value);
    card.append(el('p', 'asset-card__gain num ' + gainClass(asset.gain_cents),
      gainText(asset.gain_cents, asset.gain_pct) + ' since purchase'));

    // Value over time: purchase price, then every recorded value
    const points = [{ date: asset.purchase_date, cents: asset.purchase_price_cents },
      ...asset.valuations.map((v) => ({ date: v.date, cents: v.value_cents }))];
    const spark = el('div', 'sparkline');
    window.svgCharts.sparkline(spark, points, {
      ariaLabel: `Value history of ${asset.name}`,
      rising: asset.gain_cents >= 0,
    });
    if (spark.childElementCount) card.append(spark);

    const since = asset.value_source === 'valuation'
      ? `value from ${format.date(asset.value_date)}`
      : 'no value update yet';
    card.append(el('p', 'muted small',
      `Bought ${format.date(asset.purchase_date)} for ${format.euro(asset.purchase_price_cents)} · ${since}`));
    if (asset.notes) card.append(el('p', 'muted small asset-card__notes', asset.notes));

    // Value history with delete buttons (the purchase itself cannot be deleted)
    if (asset.valuations.length) {
      const details = el('details', 'asset-card__history');
      details.append(el('summary', null, `Value history (${asset.valuations.length})`));
      const list = el('ul', 'value-list');
      for (const valuation of [...asset.valuations].reverse()) {
        const item = el('li');
        item.append(el('span', null, format.date(valuation.date)),
          el('span', 'num', format.euro(valuation.value_cents)),
          button('×', 'btn--secondary value-list__delete', () => deleteValuation(asset, valuation),
            `Delete the value of ${format.date(valuation.date)}`));
        list.append(item);
      }
      const purchase = el('li', 'muted');
      purchase.append(el('span', null, format.date(asset.purchase_date)),
        el('span', 'num', format.euro(asset.purchase_price_cents)), el('span', 'small', 'purchase'));
      list.append(purchase);
      details.append(list);
      card.append(details);
    }

    const actions = el('div', 'card-actions');
    actions.append(
      button('Update value', 'btn', () => openValuation(asset), `Update value of ${asset.name}`),
      button('Edit', 'btn--secondary', () => openForm(asset), `Edit ${asset.name}`),
      button('Delete', 'btn--danger', () => confirmDelete({
        title: 'Delete asset?',
        text: `"${asset.name}" and all its recorded values will be removed permanently.`,
        run: async () => {
          await window.api(`/assets/${asset.id}`, { method: 'DELETE' });
          if (editingId === asset.id) closeForm();
          showPageMessage(`"${asset.name}" was deleted.`);
        },
      }), `Delete ${asset.name}`),
    );
    card.append(actions);
    return card;
  }

  function renderSummary() {
    $('total-value').textContent = format.euro(data.total_value_cents);
    const gain = $('total-gain');
    gain.textContent = gainText(data.gain_cents, data.gain_pct);
    gain.className = 'card__value num ' + gainClass(data.gain_cents);
    $('total-gain-hint').textContent = 'Purchase prices: ' + format.euro(data.total_purchase_cents);
    $('asset-count').textContent = data.assets.length;
  }

  function renderGroupChart() {
    const hasValue = data.total_value_cents > 0;
    $('group-chart-card').hidden = !hasValue;
    if (!hasValue) return;
    const slices = data.groups.map((group) => ({
      label: group.name,
      color: group.color,
      cents: group.value_cents,
      href: `#group-${group.group_id}`,
      title: `${group.name}: ${format.euro(group.value_cents)}`,
    }));
    window.svgCharts.donut($('group-donut'), slices, {
      ariaLabel: 'Asset value by group', centerLabel: 'Total', centerValue: format.euro(data.total_value_cents),
    });
    $('group-legend').replaceChildren(...data.groups.map((group) => {
      const item = el('li');
      const link = el('a', 'chart-legend__link');
      link.href = `#group-${group.group_id}`;
      const dot = el('span', 'category-dot');
      dot.style.backgroundColor = group.color;
      link.append(dot, el('span', 'chart-legend__name', group.name),
        el('span', 'num chart-legend__value',
          format.euro(group.value_cents) + ' · ' + percent.format(group.share_pct / 100).replace('+', '')));
      item.append(link);
      return item;
    }));
  }

  /** One section per group (in the order of the chart: biggest value first) */
  function renderAssets() {
    const sections = data.groups.map((group) => {
      const section = el('section', 'section asset-group');
      section.id = `group-${group.group_id}`; // target of the chart links
      section.setAttribute('aria-labelledby', `group-${group.group_id}-title`);
      const heading = el('h2', 'asset-group__title');
      heading.id = `group-${group.group_id}-title`;
      const dot = el('span', 'category-dot');
      dot.style.backgroundColor = group.color;
      dot.setAttribute('aria-hidden', 'true');
      heading.append(dot, group.name, el('span', 'muted asset-group__total num', format.euro(group.value_cents)));
      const grid = el('div', 'grid grid--3');
      grid.append(...data.assets.filter((asset) => asset.group_id === group.group_id).map(renderCard));
      section.append(heading, grid);
      return section;
    });
    $('asset-groups').replaceChildren(...sections);
    $('asset-empty').hidden = data.assets.length > 0;
  }

  /** Scrolls to an asset card after saving and highlights it briefly */
  function focusAsset(id, keepHistoryOpen = false) {
    const card = $(`asset-${id}`);
    if (!card) return;
    if (keepHistoryOpen) card.querySelector('details')?.setAttribute('open', '');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('is-highlighted');
    setTimeout(() => card.classList.remove('is-highlighted'), 2500);
  }

  // ---------- Loading ----------

  async function loadAll() {
    [data, groups] = await Promise.all([window.api('/assets'), window.api('/asset-groups')]);
    renderSummary();
    renderGroupChart();
    renderAssets();
    renderGroupTable();
    window.highlightTarget?.(); // links like /assets#asset-3 from other pages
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
  $('asset-cancel').addEventListener('click', closeForm);
  $('new-group-btn').addEventListener('click', () => openGroupDialog());
  clearErrorOnInput(form);
  clearErrorOnInput(valuationForm);
  clearErrorOnInput(groupForm);

  // Start once auth.js has confirmed the login (or right away if it already has)
  if (window.currentUser) start();
  else document.addEventListener('auth:ready', start, { once: true });
})();
