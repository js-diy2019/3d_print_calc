// Shared list + form view for printers and filaments.
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api, ApiError } from '../api.js';
import { createForm, errorText } from '../forms.js';

/**
 * @param {HTMLElement} container
 * @param {object} config
 * @param {string} config.path        API path, e.g. "/printers"
 * @param {string} config.listKey     key of the list in the response, e.g. "printers"
 * @param {string} config.itemKey     key of one item, e.g. "printer"
 * @param {string} config.title
 * @param {string} config.newTitle
 * @param {string} config.empty       empty state text
 * @param {object[]} config.fields    form field specs
 * @param {object} config.defaults    initial values for a new item
 * @param {(item) => (string|Node)[]} config.details  lines shown on the card
 * @param {(item) => (string|Node)[]} [config.badges]
 * @param {(item) => Node} [config.extraAction]  additional button on the card
 * @param {(form) => Node} [config.newFormHeader]  shown above the form for a new item
 * @param {boolean} [config.archivable=true]  false: no archive button (customers)
 * @param {(item) => string} [config.confirmDelete]  confirmation text for deleting
 */
export async function renderLibrary(container, config) {
  const status = h('div', { 'aria-live': 'polite' });
  const formSlot = h('div');
  const list = h('div', { class: 'cards' });
  const archived = h('div', { class: 'cards' });
  const archivedBox = h('details', { class: 'archived' });
  const newButton = h(
    'button',
    { type: 'button', class: 'btn btn-primary', onClick: () => openForm() },
    t('library.new'),
  );

  replace(
    container,
    h('div', { class: 'page-header' }, h('h2', {}, config.title), newButton),
    status,
    formSlot,
    list,
    archivedBox,
  );

  let items = [];

  async function load() {
    try {
      items = (await api.get(config.path))[config.listKey];
      renderList();
    } catch (error) {
      replace(status, message(errorText(error), 'error'));
    }
  }

  function renderList() {
    const active = items.filter((item) => !item.archived);
    const old = items.filter((item) => item.archived);
    replace(
      list,
      active.length === 0
        ? h(
            'div',
            { class: 'empty' },
            h('p', {}, config.empty),
            h(
              'button',
              { type: 'button', class: 'btn btn-primary', onClick: () => openForm() },
              t('library.new'),
            ),
          )
        : active.map(card),
    );
    replace(archived, old.map(card));
    replace(
      archivedBox,
      h('summary', {}, t('library.archivedSection', { count: old.length })),
      archived,
    );
    archivedBox.hidden = old.length === 0;
  }

  function card(item) {
    const badges = config.badges?.(item) ?? [];
    return h(
      'article',
      { class: `card${item.archived ? ' card-archived' : ''}` },
      h(
        'div',
        { class: 'card-main' },
        h(
          'h3',
          {},
          item.name,
          badges.map((badge) =>
            badge instanceof Node ? badge : h('span', { class: 'badge' }, badge),
          ),
        ),
        config.details(item).map((line) => h('p', { class: 'muted' }, line)),
      ),
      h(
        'div',
        { class: 'card-actions' },
        config.extraAction?.(item),
        item.archived
          ? null
          : h(
              'button',
              { type: 'button', class: 'btn btn-small', onClick: () => openForm(item) },
              t('action.edit'),
            ),
        config.archivable === false
          ? null
          : h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small',
                onClick: () => setArchived(item, !item.archived),
              },
              item.archived ? t('action.restore') : t('action.archive'),
            ),
        h(
          'button',
          { type: 'button', class: 'btn btn-small btn-danger', onClick: () => remove(item) },
          t('action.delete'),
        ),
      ),
    );
  }

  /** Body for PUT: the form fields plus the fields the form doesn't show. */
  function bodyFor(item, changes) {
    const body = {};
    for (const field of config.fields) if (field.name) body[field.name] = item[field.name];
    return { ...body, archived: item.archived, ...changes };
  }

  function openForm(item) {
    replace(status);
    newButton.hidden = true;
    // the empty state ("no printer yet") would repeat the form's purpose
    const empty = list.querySelector('.empty');
    if (empty) empty.hidden = true;
    const close = () => {
      replace(formSlot);
      newButton.hidden = false;
      if (empty) empty.hidden = false;
    };
    const form = createForm({
      fields: config.fields,
      values: item ?? config.defaults,
      submitLabel: t('action.save'),
      onCancel: close,
      onSubmit: async (values) => {
        if (item) await api.put(`${config.path}/${item.id}`, bodyFor(item, values));
        else await api.post(config.path, values);
        close();
        replace(status, message(t('common.saved'), 'success'));
        await load();
      },
    });
    replace(
      formSlot,
      h(
        'section',
        { class: 'panel' },
        h('h3', {}, item ? t('library.editTitle', { name: item.name }) : config.newTitle),
        item ? null : config.newFormHeader?.(form),
        form.element,
      ),
    );
    formSlot.querySelector('input, select, textarea')?.focus();
  }

  async function setArchived(item, archivedFlag) {
    try {
      await api.put(`${config.path}/${item.id}`, bodyFor(item, { archived: archivedFlag }));
      replace(status);
      await load();
    } catch (error) {
      replace(status, message(errorText(error), 'error'));
    }
  }

  async function remove(item) {
    const question =
      config.confirmDelete?.(item) ?? t('library.confirmDelete', { name: item.name });
    if (!window.confirm(question)) return;
    try {
      await api.delete(`${config.path}/${item.id}`);
      replace(status);
      await load();
    } catch (error) {
      const text =
        error instanceof ApiError && error.code === 'in_use'
          ? t('library.inUse', { name: item.name })
          : errorText(error);
      replace(status, message(text, 'error'));
    }
  }

  await load();
}
