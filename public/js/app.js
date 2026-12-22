// Entry point: hash router, auth state and navigation.
import { h, replace } from './dom.js';
import { t } from './i18n/index.js';
import { api, setUnauthenticatedHandler } from './api.js';
import * as login from './views/login.js';
import * as invite from './views/invite.js';
import * as calculator from './views/calculator.js';
import * as printers from './views/printers.js';
import * as filaments from './views/filaments.js';
import * as spools from './views/spools.js';
import * as settings from './views/settings.js';
import * as admin from './views/admin.js';
import * as jobs from './views/jobs.js';
import * as job from './views/job.js';
import * as quote from './views/quote.js';
import * as customers from './views/customers.js';
import * as setup from './views/setup.js';

const main = document.getElementById('app');
const nav = document.getElementById('nav');
const navToggle = document.getElementById('nav-toggle');

let user = null;

/** Routes: path pattern → view. `public` routes work without login. */
const ROUTES = [
  { pattern: /^\/login$/, view: login, public: true },
  { pattern: /^\/invite\/([A-Za-z0-9_-]+)$/, view: invite, public: true, params: ['token'] },
  { pattern: /^\/$/, view: calculator, nav: 'calculator' },
  { pattern: /^\/jobs$/, view: jobs, nav: 'jobs' },
  { pattern: /^\/jobs\/(\d+)$/, view: job, nav: 'jobs', params: ['id'] },
  { pattern: /^\/jobs\/(\d+)\/edit$/, view: calculator, nav: 'jobs', params: ['id'] },
  { pattern: /^\/jobs\/(\d+)\/quote$/, view: quote, nav: 'jobs', params: ['id'] },
  { pattern: /^\/customers$/, view: customers, nav: 'customers' },
  { pattern: /^\/setup$/, view: setup },
  { pattern: /^\/printers$/, view: printers, nav: 'printers' },
  { pattern: /^\/filaments$/, view: filaments, nav: 'filaments' },
  { pattern: /^\/filaments\/(\d+)\/spools$/, view: spools, nav: 'filaments', params: ['id'] },
  { pattern: /^\/settings$/, view: settings, nav: 'settings' },
  { pattern: /^\/admin$/, view: admin, nav: 'admin', admin: true },
];

const NAV_ITEMS = [
  { id: 'calculator', href: '#/', label: 'nav.calculator' },
  { id: 'jobs', href: '#/jobs', label: 'nav.jobs' },
  { id: 'customers', href: '#/customers', label: 'nav.customers' },
  { id: 'printers', href: '#/printers', label: 'nav.printers' },
  { id: 'filaments', href: '#/filaments', label: 'nav.filaments' },
  { id: 'settings', href: '#/settings', label: 'nav.settings' },
  { id: 'admin', href: '#/admin', label: 'nav.admin', admin: true },
];

function currentPath() {
  return location.hash.replace(/^#/, '') || '/';
}

function navigate(path) {
  if (currentPath() === path) route();
  else location.hash = path;
}

function renderNav(active) {
  const loggedIn = Boolean(user);
  nav.hidden = !loggedIn;
  navToggle.hidden = !loggedIn;
  if (!loggedIn) return replace(nav);
  replace(
    nav,
    h(
      'ul',
      {},
      NAV_ITEMS.filter((item) => !item.admin || user.role === 'admin').map((item) =>
        h(
          'li',
          {},
          h(
            'a',
            { href: item.href, 'aria-current': item.id === active ? 'page' : null },
            t(item.label),
          ),
        ),
      ),
      h(
        'li',
        { class: 'nav-user' },
        h('span', { class: 'muted' }, t('nav.loggedInAs', { name: user.displayName })),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            title: t('nav.loggedInAs', { name: user.displayName }),
            onClick: logout,
          },
          t('nav.logout'),
        ),
      ),
    ),
  );
}

function closeMenu() {
  nav.classList.remove('open');
  navToggle.setAttribute('aria-expanded', 'false');
}

async function logout() {
  try {
    await api.post('/auth/logout');
  } finally {
    user = null;
    navigate('/login');
  }
}

function onLogin(loggedInUser) {
  user = loggedInUser;
  navigate('/');
}

async function route() {
  closeMenu();
  const path = currentPath();
  let match = null;
  const found = ROUTES.find((r) => (match = path.match(r.pattern)));

  if (!found) {
    renderNav(null);
    return replace(
      main,
      h(
        'section',
        { class: 'panel' },
        h('h2', {}, t('notFound.title')),
        h('a', { href: '#/', class: 'btn' }, t('notFound.back')),
      ),
    );
  }
  if (!found.public && !user) return navigate('/login');
  if (found.view === login && user) return navigate('/');
  if (found.admin && user?.role !== 'admin') return navigate('/');

  const params = Object.fromEntries((found.params ?? []).map((name, i) => [name, match[i + 1]]));
  renderNav(found.nav);
  replace(main, h('p', { class: 'muted' }, t('app.loading')));
  await found.view.render(main, { ...params, user, onLogin, navigate });
}

async function start() {
  document.title = t('app.title');
  document.getElementById('app-title').textContent = t('app.title');
  document.getElementById('skip-link').textContent = t('app.skipToContent');
  navToggle.textContent = t('nav.menu');
  navToggle.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(open));
  });

  setUnauthenticatedHandler(() => {
    user = null;
    navigate('/login');
  });

  try {
    user = (await api.get('/auth/me')).user;
  } catch {
    user = null;
  }
  window.addEventListener('hashchange', route);
  route();
}

start();
