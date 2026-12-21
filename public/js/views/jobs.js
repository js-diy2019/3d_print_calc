// Saved jobs: list with status filter, search and CSV export.
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { errorText } from '../forms.js';
import { formatEuro, formatDate } from '../format.js';
import { JOB_STATUSES } from '../calculator-model.js';

export function statusBadge(status) {
  return h('span', { class: `badge status-${status}` }, t(`jobs.status.${status}`));
}

export async function render(container, { user }) {
  const filterKey = `jobs:filter:${user.id}`;
  const params = new URLSearchParams(sessionStorage.getItem(filterKey) ?? '');
  const statusSelect = h(
    'select',
    { id: 'jobs-status', onChange: () => load() },
    h('option', { value: '' }, t('jobs.allStatuses')),
    JOB_STATUSES.map((status) =>
      h(
        'option',
        { value: status, selected: params.get('status') === status },
        t(`jobs.status.${status}`),
      ),
    ),
  );
  let timer = null;
  const search = h('input', {
    id: 'jobs-search',
    type: 'search',
    value: params.get('q') ?? '',
    placeholder: t('jobs.searchPlaceholder'),
    autocomplete: 'off',
    onInput: () => {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    },
  });
  const exportLink = h('a', { class: 'btn', download: '' }, t('jobs.exportCsv'));
  const status = h('div', { 'aria-live': 'polite' });
  const list = h('div', { class: 'job-list' });

  replace(
    container,
    h(
      'div',
      { class: 'page-header' },
      h('h2', {}, t('jobs.title')),
      h('a', { href: '#/', class: 'btn btn-primary' }, t('jobs.new')),
    ),
    h(
      'div',
      { class: 'filters' },
      h('div', { class: 'field' }, h('label', { for: 'jobs-search' }, t('jobs.search')), search),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'jobs-status' }, t('jobs.status')),
        statusSelect,
      ),
      h('div', { class: 'filters-action' }, exportLink),
    ),
    status,
    list,
  );

  let requestId = 0;
  async function load() {
    const query = new URLSearchParams();
    if (statusSelect.value) query.set('status', statusSelect.value);
    if (search.value.trim()) query.set('q', search.value.trim());
    const qs = query.toString();
    sessionStorage.setItem(filterKey, qs);
    exportLink.href = `/api/jobs/export.csv${qs ? `?${qs}` : ''}`;
    const current = ++requestId;
    try {
      const { jobs } = await api.get(`/jobs${qs ? `?${qs}` : ''}`);
      if (current !== requestId) return; // an older answer arriving late
      replace(status);
      renderList(jobs, Boolean(qs));
    } catch (error) {
      replace(status, message(errorText(error), 'error'));
    }
  }

  function renderList(jobs, filtered) {
    exportLink.hidden = jobs.length === 0;
    if (jobs.length === 0) {
      replace(
        list,
        h(
          'div',
          { class: 'empty' },
          h('p', {}, filtered ? t('jobs.noMatches') : t('jobs.empty')),
          filtered
            ? null
            : h('a', { href: '#/', class: 'btn btn-primary' }, t('jobs.toCalculator')),
        ),
      );
      return;
    }
    replace(
      list,
      h('p', { class: 'muted small' }, t('jobs.count', { count: jobs.length })),
      h(
        'ul',
        { class: 'job-items' },
        jobs.map((job) =>
          h(
            'li',
            {},
            h(
              'a',
              { href: `#/jobs/${job.id}`, class: 'job-item' },
              h(
                'span',
                { class: 'job-item-main' },
                h('strong', { class: 'job-item-title' }, job.title),
                h(
                  'span',
                  { class: 'muted small' },
                  [
                    job.customerName,
                    t('jobs.pieces', { count: job.quantity }),
                    formatDate(job.updatedAt),
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              ),
              h(
                'span',
                { class: 'job-item-side' },
                h('strong', { class: 'job-item-price' }, formatEuro(job.grossCt)),
                statusBadge(job.status),
              ),
            ),
          ),
        ),
      ),
    );
  }

  await load();
}
