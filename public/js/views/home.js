import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { errorText } from '../forms.js';

// Placeholder until the calculator (phase 5): shows how many printers and filaments exist.
export async function render(container, { user }) {
  const tiles = h('div', { class: 'tiles' });
  replace(
    container,
    h('div', { class: 'page-header' }, h('h2', {}, t('home.welcome', { name: user.displayName }))),
    message(t('home.comingSoon'), 'info'),
    tiles,
  );
  try {
    const [{ printers }, { filaments }] = await Promise.all([
      api.get('/printers'),
      api.get('/filaments'),
    ]);
    const tile = (title, count, href) =>
      h(
        'a',
        { class: 'tile', href },
        h('span', { class: 'tile-title' }, title),
        h('span', { class: 'tile-value' }, String(count)),
        h('span', { class: 'muted' }, t('home.manage')),
      );
    replace(
      tiles,
      tile(t('home.printers'), printers.filter((p) => !p.archived).length, '#/printers'),
      tile(t('home.filaments'), filaments.filter((f) => !f.archived).length, '#/filaments'),
    );
  } catch (error) {
    replace(tiles, message(errorText(error), 'error'));
  }
}
