// Spools of one filament: remaining weight, corrections and history.
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm, errorText } from '../forms.js';
import { formatDateTime, formatNumber } from '../format.js';

/** "Spule 2" or "Spule 2 (Regal oben)". */
export function spoolName({ number, label }) {
  return label ? t('spools.nameWithLabel', { number, label }) : t('spools.name', { number });
}

const grams = (value) => formatNumber(value, 1);

const labelField = () => ({
  name: 'label',
  label: t('spools.label'),
  kind: 'text',
  maxLength: 100,
  placeholder: t('spools.labelPlaceholder'),
  showOptional: true,
});
const openedField = () => ({
  name: 'opened',
  label: t('spools.opened'),
  kind: 'checkbox',
  wide: true,
});
const weightField = (name, label, min) => ({
  name,
  label,
  kind: 'number',
  required: true,
  min,
  max: 100_000,
  unit: t('unit.grams'),
  hint: t('spools.weightHint'),
});

export async function render(container, { id }) {
  let filament;
  try {
    filament = (await api.get(`/filaments/${id}`)).filament;
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }

  const status = h('div', { 'aria-live': 'polite' });
  const formSlot = h('div');
  const total = h('p', { class: 'muted' });
  const list = h('div');
  const newButton = h(
    'button',
    { type: 'button', class: 'btn btn-primary', onClick: () => openNew() },
    t('spools.new'),
  );

  replace(
    container,
    h(
      'div',
      { class: 'page-header' },
      h('div', {}, h('h2', {}, t('spools.pageTitle', { name: filament.name })), total),
      h(
        'div',
        { class: 'card-actions' },
        h('a', { href: '#/filaments', class: 'btn' }, t('spools.back')),
        newButton,
      ),
    ),
    status,
    formSlot,
    list,
  );

  async function run(action) {
    try {
      replace(status);
      await action();
    } catch (error) {
      replace(status, message(errorText(error), 'error'));
    }
  }

  async function load() {
    const { spools } = await api.get(`/spools?filamentId=${filament.id}`);
    const active = spools.filter((s) => !s.empty);
    const empty = spools.filter((s) => s.empty);
    total.textContent = t('spools.total', {
      grams: grams(active.reduce((sum, s) => sum + s.remainingG, 0)),
    });
    replace(
      list,
      spools.length === 0
        ? h('div', { class: 'empty' }, h('p', {}, t('spools.none')))
        : h('div', { class: 'cards' }, active.map(card)),
      empty.length > 0
        ? h(
            'details',
            { class: 'archived' },
            h('summary', {}, t('spools.emptySection', { count: empty.length })),
            h('div', { class: 'cards' }, empty.map(card)),
          )
        : null,
    );
  }

  function openForm(title, options) {
    const close = () => replace(formSlot);
    const form = createForm({
      submitLabel: t('action.save'),
      ...options,
      onCancel: close,
      onSubmit: async (values) => {
        await options.onSubmit(values);
        close();
        await run(load);
        if (!status.hasChildNodes()) replace(status, message(t('common.saved'), 'success'));
      },
    });
    replace(status);
    replace(formSlot, h('section', { class: 'panel' }, h('h3', {}, title), form.element));
    formSlot.scrollIntoView({ block: 'nearest' });
    formSlot.querySelector('input')?.focus();
  }

  const openNew = () =>
    openForm(t('spools.new'), {
      fields: [weightField('weightG', t('spools.weight'), 0.01), labelField(), openedField()],
      values: { weightG: filament.spoolWeightG },
      onSubmit: (values) => api.post('/spools', { ...values, filamentId: filament.id }),
    });

  const openEdit = (spool) =>
    openForm(t('library.editTitle', { name: spoolName(spool) }), {
      fields: [labelField(), openedField()],
      values: spool,
      onSubmit: (values) => api.put(`/spools/${spool.id}`, values),
    });

  const openCorrect = (spool) =>
    openForm(`${spoolName(spool)}: ${t('spools.correct')}`, {
      fields: [
        weightField('remainingG', t('spools.remainingField'), 0),
        { name: 'note', label: t('spools.note'), kind: 'text', maxLength: 200, showOptional: true },
      ],
      values: { remainingG: spool.remainingG },
      onSubmit: (values) => api.post(`/spools/${spool.id}/correct`, values),
    });

  function history(spool) {
    const slot = h('div');
    const details = h('details', {}, h('summary', {}, t('spools.history')), slot);
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      run(async () => {
        const { movements } = await api.get(`/spools/${spool.id}/movements`);
        replace(slot, h('ul', { class: 'spool-history' }, movements.map(historyLine)));
      });
    });
    return details;
  }

  function historyLine(movement) {
    const reason =
      movement.kind !== 'consumed'
        ? movement.note
        : movement.jobId
          ? h('a', { href: `#/jobs/${movement.jobId}` }, movement.jobTitle)
          : t('spools.deletedJob');
    return h(
      'li',
      {},
      h(
        'span',
        {},
        t(`spools.movement.${movement.kind}`),
        reason ? [': ', reason] : null,
        h('br'),
        h('span', { class: 'muted small' }, formatDateTime(movement.createdAt)),
      ),
      h('span', {}, `${movement.grams < 0 ? '−' : '+'}${grams(Math.abs(movement.grams))} g`),
    );
  }

  function card(spool) {
    const name = spoolName(spool);
    const button = (label, onClick, extra = '') =>
      h('button', { type: 'button', class: `btn btn-small${extra}`, onClick }, label);
    const badge = spool.empty ? 'empty' : spool.opened ? 'opened' : null;
    return h(
      'article',
      { class: `card${spool.empty ? ' card-archived' : ''}` },
      h(
        'div',
        { class: 'card-main' },
        h('h3', {}, name, badge ? h('span', { class: 'badge' }, t(`spools.badge.${badge}`)) : null),
        h(
          'p',
          { class: 'spool-remaining' },
          t('spools.remaining', { grams: grams(spool.remainingG) }),
        ),
        history(spool),
      ),
      h(
        'div',
        { class: 'card-actions' },
        button(t('spools.correct'), () => openCorrect(spool)),
        spool.empty
          ? null
          : button(t('spools.markEmpty'), () => {
              const question = t('spools.confirmEmpty', { name, grams: grams(spool.remainingG) });
              if (!window.confirm(question)) return;
              run(async () => {
                await api.post(`/spools/${spool.id}/empty`);
                await load();
              });
            }),
        button(t('action.edit'), () => openEdit(spool)),
        button(
          t('action.delete'),
          () => {
            if (!window.confirm(t('spools.confirmDelete', { name }))) return;
            run(async () => {
              await api.delete(`/spools/${spool.id}`);
              await load();
            });
          },
          ' btn-danger',
        ),
      ),
    );
  }

  await run(load);
}
