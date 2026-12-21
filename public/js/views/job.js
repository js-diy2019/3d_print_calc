// One saved job: frozen result, status, and actions (edit, quote, duplicate, recalculate, delete).
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { errorText } from '../forms.js';
import { formatEuro, formatDate, formatDateTime, formatNumber, formatDuration } from '../format.js';
import { JOB_STATUSES } from '../calculator-model.js';
import { resultElements } from './result.js';
import { statusBadge } from './jobs.js';

/** The job body for PUT, from a job as the API returns it. */
export function jobBody(job, changes = {}) {
  const keys = [
    'title',
    'status',
    'customerId',
    'printerId',
    'quantity',
    'partsPerPlate',
    'printMinutesPerPlate',
    'prepMinutesPerPlate',
    'postMinutesPerPart',
    'markup',
    'marketplaceFee',
    'packagingCtPerPart',
    'discount',
    'filaments',
    'extras',
    'sourceFileName',
    'notes',
  ];
  return { ...Object.fromEntries(keys.map((key) => [key, job[key]])), ...changes };
}

export async function render(container, { id, navigate }) {
  let job;
  try {
    job = (await api.get(`/jobs/${id}`)).job;
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }

  const status = h('div', { 'aria-live': 'polite' });
  const show = (text, type) => replace(status, message(text, type));

  async function run(action) {
    try {
      await action();
    } catch (error) {
      show(errorText(error), 'error');
    }
  }

  function draw() {
    const { snapshot, result } = job;
    const statusSelect = h(
      'select',
      {
        id: 'job-status',
        onChange: (event) =>
          run(async () => {
            job = (await api.put(`/jobs/${job.id}`, jobBody(job, { status: event.target.value })))
              .job;
            draw();
            show(t('jobs.statusSaved', { status: t(`jobs.status.${job.status}`) }), 'success');
          }),
      },
      JOB_STATUSES.map((s) =>
        h('option', { value: s, selected: s === job.status }, t(`jobs.status.${s}`)),
      ),
    );

    const fact = (label, value) =>
      value ? h('div', {}, h('dt', {}, label), h('dd', {}, value)) : null;
    const filamentNames = new Map(snapshot.filaments.map((f) => [f.id, f.name]));

    replace(
      container,
      h(
        'div',
        { class: 'page-header' },
        h('div', {}, h('h2', {}, job.title, ' ', statusBadge(job.status))),
        h('a', { href: '#/jobs', class: 'btn btn-small' }, t('jobs.backToList')),
      ),
      status,
      job.pricesChanged
        ? h(
            'div',
            { class: 'message message-warn' },
            h('p', {}, t('jobs.pricesChanged', { date: formatDate(snapshot.takenAt) })),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small',
                onClick: () =>
                  run(async () => {
                    if (!window.confirm(t('jobs.confirmRecalculate'))) return;
                    const before = job.result.grossCt;
                    job = (await api.post(`/jobs/${job.id}/recalculate`)).job;
                    draw();
                    show(
                      t('jobs.recalculated', {
                        before: formatEuro(before),
                        after: formatEuro(job.result.grossCt),
                      }),
                      'success',
                    );
                  }),
              },
              t('jobs.recalculate'),
            ),
          )
        : null,
      h(
        'div',
        { class: 'job-actions' },
        h('a', { href: `#/jobs/${job.id}/quote`, class: 'btn btn-primary' }, t('jobs.quote')),
        h('a', { href: `#/jobs/${job.id}/edit`, class: 'btn' }, t('action.edit')),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            onClick: () =>
              run(async () => {
                const copy = (
                  await api.post(`/jobs/${job.id}/duplicate`, {
                    title: t('jobs.copyTitle', { title: job.title }).slice(0, 200),
                  })
                ).job;
                navigate(`/jobs/${copy.id}`);
              }),
          },
          t('jobs.duplicate'),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-danger',
            onClick: () =>
              run(async () => {
                if (!window.confirm(t('jobs.confirmDelete', { title: job.title }))) return;
                await api.delete(`/jobs/${job.id}`);
                navigate('/jobs');
              }),
          },
          t('action.delete'),
        ),
      ),
      h(
        'div',
        { class: 'job-layout' },
        h(
          'section',
          { class: 'panel' },
          h('h3', {}, t('jobs.details')),
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'job-status' }, t('jobs.status')),
            statusSelect,
          ),
          h(
            'dl',
            { class: 'facts' },
            fact(t('jobs.customer'), job.customer?.name ?? t('jobs.noCustomer')),
            fact(t('calculator.printer'), snapshot.printer.name),
            fact(t('calculator.quantity'), formatNumber(job.quantity, 0)),
            fact(t('calculator.partsPerPlate'), formatNumber(job.partsPerPlate, 0)),
            fact(t('calculator.printTime'), formatDuration(job.printMinutesPerPlate)),
            fact(
              t('calculator.section.filament'),
              job.filaments
                .map(
                  (f) =>
                    `${filamentNames.get(f.filamentId)} (${formatNumber(f.gramsPerPlate, 1)} g)`,
                )
                .join(', ') || '–',
            ),
            fact(t('jobs.sourceFile'), job.sourceFileName),
            fact(t('jobs.pricesFrom'), formatDateTime(snapshot.takenAt)),
            fact(t('jobs.created'), formatDateTime(job.createdAt)),
            fact(t('jobs.updated'), formatDateTime(job.updatedAt)),
          ),
          job.notes
            ? h('div', {}, h('h4', {}, t('jobs.notes')), h('p', { class: 'pre-line' }, job.notes))
            : null,
        ),
        h(
          'section',
          { class: 'panel calc-result' },
          resultElements(result, {
            smallBusiness: snapshot.settings.smallBusiness,
            quantity: job.quantity,
          }),
        ),
      ),
    );
  }

  draw();
}
