import { t } from './i18n/index.js';

function render() {
  document.title = t('app.title');
  document.getElementById('app-title').textContent = t('app.title');

  const main = document.getElementById('app');
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = t('app.comingSoon');
  main.replaceChildren(p);
}

render();
