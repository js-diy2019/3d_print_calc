import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm } from '../forms.js';
import { formatDate } from '../format.js';

export async function render(container, { token, onLogin }) {
  const panel = h('section', { class: 'panel panel-narrow' }, h('h2', {}, t('invite.title')));
  replace(container, panel);

  let invite;
  try {
    invite = await api.get(`/invites/${encodeURIComponent(token)}`);
  } catch {
    panel.append(
      message(t('invite.invalid'), 'error'),
      h('a', { href: '#/login', class: 'btn' }, t('invite.toLogin')),
    );
    return;
  }

  const fields = [
    invite.email
      ? null
      : {
          name: 'email',
          label: t('invite.email'),
          kind: 'email',
          required: true,
          autocomplete: 'email',
          wide: true,
        },
    {
      name: 'displayName',
      label: t('invite.displayName'),
      kind: 'text',
      required: true,
      maxLength: 100,
      autocomplete: 'name',
      wide: true,
    },
    {
      name: 'password',
      label: t('invite.password'),
      kind: 'password',
      required: true,
      minLength: 10,
      minLengthMessage: 'validation.passwordLength',
      autocomplete: 'new-password',
      hint: t('invite.passwordHint'),
      wide: true,
    },
    {
      name: 'passwordRepeat',
      label: t('invite.passwordRepeat'),
      kind: 'password',
      required: true,
      autocomplete: 'new-password',
      wide: true,
    },
  ].filter(Boolean);

  const form = createForm({
    fields,
    values: { email: invite.email },
    submitLabel: t('invite.submit'),
    validate: (values) =>
      values.password !== values.passwordRepeat
        ? ['passwordRepeat', 'invite.passwordMismatch']
        : null,
    onSubmit: async ({ passwordRepeat: _repeat, ...values }) => {
      const { user } = await api.post(`/invites/${encodeURIComponent(token)}/accept`, values);
      onLogin(user);
    },
  });

  panel.append(
    h('p', {}, t('invite.intro', { date: formatDate(invite.expiresAt) })),
    invite.email ? h('p', { class: 'muted' }, `${t('invite.email')}: ${invite.email}`) : null,
    form.element,
  );
}
