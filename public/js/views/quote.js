// Printable quote for a job ("Save as PDF" in the browser's print dialog).
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { errorText } from '../forms.js';
import { formatEuro, formatUnitEuro, formatNumber, formatPercent, formatDate } from '../format.js';

/** Multi-line text as lines (no innerHTML). */
const lines = (text) => (text ?? '').split('\n').map((line, i) => [i ? h('br') : null, line]);

export async function render(container, { id }) {
  let job;
  let settings;
  try {
    [{ job }, { settings }] = await Promise.all([api.get(`/jobs/${id}`), api.get('/settings')]);
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }

  const r = job.result;
  const small = job.snapshot.settings.smallBusiness;
  const customer = job.customer;
  const today = formatDate(new Date().toISOString());
  const row = (label, cents, cls) =>
    h(
      'tr',
      { class: cls },
      h('th', { scope: 'row', colspan: 3 }, label),
      h('td', {}, formatEuro(cents)),
    );

  replace(
    container,
    h(
      'div',
      { class: 'no-print quote-toolbar' },
      h('a', { href: `#/jobs/${job.id}`, class: 'btn' }, t('jobs.back')),
      h(
        'button',
        { type: 'button', class: 'btn btn-primary', onClick: () => window.print() },
        t('quote.print'),
      ),
    ),
    settings.companyName
      ? null
      : h(
          'p',
          { class: 'message message-info no-print' },
          t('quote.noCompany'),
          ' ',
          h('a', { href: '#/settings' }, t('nav.settings')),
        ),
    h(
      'article',
      { class: 'quote' },
      // no empty space at the top when there is neither a customer nor company details
      !customer && !settings.companyName && !settings.companyAddress
        ? null
        : h(
            'header',
            { class: 'quote-header' },
            h(
              'div',
              { class: 'quote-to' },
              customer
                ? [
                    h('p', { class: 'quote-sender small muted' }, settings.companyName ?? ''),
                    h('p', {}, h('strong', {}, customer.name)),
                    customer.address ? h('p', {}, lines(customer.address)) : null,
                    customer.email ? h('p', { class: 'small' }, customer.email) : null,
                  ]
                : null,
            ),
            h(
              'div',
              { class: 'quote-from' },
              settings.companyName ? h('p', {}, h('strong', {}, settings.companyName)) : null,
              settings.companyAddress ? h('p', {}, lines(settings.companyAddress)) : null,
            ),
          ),
      h('h2', { class: 'quote-title' }, t('quote.title')),
      h('p', { class: 'quote-meta' }, t('quote.date', { date: today })),
      h(
        'div',
        { class: 'table-scroll' },
        h(
          'table',
          { class: 'quote-table' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { scope: 'col' }, t('quote.description')),
              h('th', { scope: 'col' }, t('quote.quantity')),
              h('th', { scope: 'col' }, small ? t('quote.unitPrice') : t('quote.unitPriceNet')),
              h('th', { scope: 'col' }, small ? t('quote.total') : t('quote.totalNet')),
            ),
          ),
          h(
            'tbody',
            {},
            h(
              'tr',
              {},
              h('td', {}, job.title),
              h('td', {}, `${formatNumber(job.quantity, 0)} ${t('unit.pieces')}`),
              h('td', {}, formatUnitEuro(r.netPerPartCt)),
              h('td', {}, formatEuro(r.netCt)),
            ),
          ),
          h(
            'tfoot',
            {},
            small
              ? row(t('quote.grandTotal'), r.grossCt, 'grand')
              : [
                  row(t('quote.sumNet'), r.netCt),
                  row(t('quote.vat', { rate: formatPercent(r.vatRate, 1) }), r.vatCt),
                  row(t('quote.grandTotal'), r.grossCt, 'grand'),
                ],
          ),
        ),
      ),
      small ? h('p', { class: 'quote-note' }, t('calculator.smallBusinessNote')) : null,
      settings.quoteFooter
        ? h('footer', { class: 'quote-footer' }, lines(settings.quoteFooter))
        : null,
    ),
  );
}
