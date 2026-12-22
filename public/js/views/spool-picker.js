// Panel to choose the spools a finished job was printed from, with a live preview of the split.
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { errorText } from '../forms.js';
import { formatNumber } from '../format.js';
import { spoolGroups } from '../stock-model.js';
import { planConsumption } from '/shared/calc.js';
import { spoolName } from './spools.js';

/**
 * @param {object} options
 * @param {object} options.job      job as the API returns it
 * @param {object[]} options.spools all spools of the user, in suggested order
 * @param {(spoolIds: number[]) => Promise<void>} options.onSubmit
 * @param {() => void} options.onCancel
 * @returns {HTMLElement|null} null if there is no spool to choose from
 */
export function spoolPicker({ job, spools, onSubmit, onCancel }) {
  const groups = spoolGroups(job, spools);
  if (groups.every((group) => group.spools.length === 0)) return null;
  const names = new Map(job.snapshot.filaments.map((f) => [f.id, f.name]));
  const chosen = new Set(groups.flatMap((group) => group.suggested));
  const status = h('div', { 'aria-live': 'polite' });

  function groupElement(group) {
    const previews = new Map();
    const missingLine = h('p', { class: 'hint', 'aria-live': 'polite' });
    const update = () => {
      const picked = group.spools.filter((s) => chosen.has(s.id));
      const plan = planConsumption(group.grams, picked);
      const taken = new Map(plan.items.map((item) => [item.spoolId, item.grams]));
      for (const spool of group.spools) {
        const grams = taken.get(spool.id);
        previews.get(spool.id).textContent = grams
          ? t('spoolPicker.taken', {
              grams: formatNumber(grams, 1),
              left: formatNumber(spool.remainingG - grams, 1),
            })
          : t('spoolPicker.available', { grams: formatNumber(spool.remainingG, 1) });
      }
      missingLine.textContent =
        plan.missing > 0 && picked.length > 0
          ? t('spoolPicker.missing', { grams: formatNumber(plan.missing, 1) })
          : '';
    };
    const choices = group.spools.map((spool) => {
      const preview = h('span', { class: 'muted small' });
      previews.set(spool.id, preview);
      return h(
        'label',
        { class: 'checkbox spool-choice' },
        h('input', {
          type: 'checkbox',
          checked: chosen.has(spool.id),
          onChange: (event) => {
            if (event.target.checked) chosen.add(spool.id);
            else chosen.delete(spool.id);
            update();
          },
        }),
        h('span', {}, spoolName(spool), ' · ', preview),
      );
    });
    update();
    return h(
      'fieldset',
      { class: 'spool-group' },
      h(
        'legend',
        {},
        t('spoolPicker.needed', {
          name: names.get(group.filamentId),
          grams: formatNumber(group.grams, 1),
        }),
      ),
      choices.length > 0 ? choices : h('p', { class: 'muted' }, t('spoolPicker.noSpools')),
      missingLine,
    );
  }

  const submit = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary',
      onClick: async () => {
        submit.disabled = true;
        try {
          await onSubmit([...chosen]);
        } catch (error) {
          replace(status, message(errorText(error), 'error'));
        } finally {
          submit.disabled = false;
        }
      },
    },
    t(job.status === 'done' ? 'spoolPicker.submitChange' : 'spoolPicker.submit'),
  );

  return h(
    'section',
    { class: 'panel' },
    h('h3', {}, t('spoolPicker.title')),
    h('p', { class: 'muted' }, t('spoolPicker.intro')),
    status,
    groups.map(groupElement),
    h(
      'div',
      { class: 'form-actions' },
      submit,
      h('button', { type: 'button', class: 'btn', onClick: onCancel }, t('action.cancel')),
    ),
  );
}
