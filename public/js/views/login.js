import { h, replace } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm } from '../forms.js';

export function render(container, { onLogin }) {
  const form = createForm({
    fields: [
      {
        name: 'email',
        label: t('login.email'),
        kind: 'email',
        required: true,
        autocomplete: 'username',
        wide: true,
      },
      {
        name: 'password',
        label: t('login.password'),
        kind: 'password',
        required: true,
        autocomplete: 'current-password',
        wide: true,
      },
    ],
    submitLabel: t('login.submit'),
    onSubmit: async (values) => {
      const { user } = await api.post('/auth/login', values);
      onLogin(user);
    },
  });
  replace(
    container,
    h(
      'section',
      { class: 'panel panel-narrow' },
      h('h2', {}, t('login.title')),
      form.element,
      h('p', { class: 'muted small' }, t('login.noAccount')),
    ),
  );
  container.querySelector('input')?.focus();
}
