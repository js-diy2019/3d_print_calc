import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm, errorText } from '../forms.js';
import { formatDate, formatDateTime } from '../format.js';

export async function render(container, { user: me }) {
  const inviteStatus = h('div', { 'aria-live': 'polite' });
  const createdSlot = h('div');
  const invitesList = h('ul', { class: 'list' });
  const usersStatus = h('div', { 'aria-live': 'polite' });
  const usersList = h('ul', { class: 'list' });

  const form = createForm({
    fields: [
      {
        name: 'email',
        label: t('admin.inviteEmail'),
        kind: 'email',
        hint: t('admin.inviteEmailHint'),
        wide: true,
      },
    ],
    submitLabel: t('admin.createInvite'),
    onSubmit: async ({ email }) => {
      const invite = await api.post('/admin/invites', email ? { email } : {});
      showCreated(invite);
      await loadInvites();
    },
  });

  replace(
    container,
    h('div', { class: 'page-header' }, h('h2', {}, t('admin.title'))),
    h(
      'section',
      { class: 'panel' },
      h('h3', {}, t('admin.invites')),
      form.element,
      createdSlot,
      inviteStatus,
      invitesList,
    ),
    h('section', { class: 'panel' }, h('h3', {}, t('admin.users')), usersStatus, usersList),
  );

  function showCreated(invite) {
    const input = h('input', {
      type: 'text',
      readonly: true,
      value: invite.url,
      class: 'copy-input',
    });
    const copyButton = h('button', { type: 'button', class: 'btn btn-small' }, t('action.copy'));
    copyButton.addEventListener('click', async () => {
      input.select();
      try {
        await navigator.clipboard.writeText(invite.url);
      } catch {
        document.execCommand?.('copy');
      }
      copyButton.textContent = t('action.copied');
      setTimeout(() => (copyButton.textContent = t('action.copy')), 1500);
    });
    replace(
      createdSlot,
      h(
        'div',
        { class: 'message message-success' },
        h('p', {}, t('admin.inviteCreated', { date: formatDate(invite.expiresAt) })),
        h('div', { class: 'copy-row' }, input, copyButton),
      ),
    );
    input.focus();
    input.select();
  }

  async function loadInvites() {
    try {
      const { invites } = await api.get('/admin/invites');
      replace(
        invitesList,
        invites.length === 0
          ? h('li', { class: 'muted' }, t('admin.noInvites'))
          : invites.map((invite) =>
              h(
                'li',
                { class: 'list-item' },
                h(
                  'div',
                  {},
                  h(
                    'strong',
                    {},
                    invite.email
                      ? t('admin.inviteFor', { email: invite.email })
                      : t('admin.inviteAnyone'),
                  ),
                  h(
                    'p',
                    { class: 'muted' },
                    t(`admin.inviteStatus.${invite.status}`, {
                      date: formatDate(invite.expiresAt),
                      email: invite.usedBy ?? '',
                    }),
                  ),
                ),
                invite.status === 'open'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        class: 'btn btn-small btn-danger',
                        onClick: () => revoke(invite),
                      },
                      t('admin.revoke'),
                    )
                  : null,
              ),
            ),
      );
    } catch (error) {
      replace(inviteStatus, message(errorText(error), 'error'));
    }
  }

  async function revoke(invite) {
    if (!window.confirm(t('admin.confirmRevoke'))) return;
    try {
      await api.delete(`/admin/invites/${invite.id}`);
      replace(inviteStatus);
      await loadInvites();
    } catch (error) {
      replace(inviteStatus, message(errorText(error), 'error'));
    }
  }

  async function loadUsers() {
    try {
      const { users } = await api.get('/admin/users');
      replace(
        usersList,
        users.map((u) =>
          h(
            'li',
            { class: `list-item${u.isActive ? '' : ' inactive'}` },
            h(
              'div',
              {},
              h(
                'strong',
                {},
                u.displayName,
                h('span', { class: 'badge' }, t(`admin.role.${u.role}`)),
                u.isActive ? null : h('span', { class: 'badge badge-warn' }, t('admin.inactive')),
              ),
              h('p', { class: 'muted' }, u.email),
              h(
                'p',
                { class: 'muted small' },
                u.lastLoginAt
                  ? t('admin.lastLogin', { date: formatDateTime(u.lastLoginAt) })
                  : t('admin.neverLoggedIn'),
              ),
            ),
            u.id === me.id
              ? null
              : h(
                  'button',
                  {
                    type: 'button',
                    class: `btn btn-small${u.isActive ? ' btn-danger' : ''}`,
                    onClick: () => setActive(u, !u.isActive),
                  },
                  u.isActive ? t('admin.deactivate') : t('admin.activate'),
                ),
          ),
        ),
      );
    } catch (error) {
      replace(usersStatus, message(errorText(error), 'error'));
    }
  }

  async function setActive(u, isActive) {
    if (!isActive && !window.confirm(t('admin.confirmDeactivate', { name: u.displayName }))) return;
    try {
      await api.patch(`/admin/users/${u.id}`, { isActive });
      replace(usersStatus);
      await loadUsers();
    } catch (error) {
      replace(usersStatus, message(errorText(error), 'error'));
    }
  }

  await Promise.all([loadInvites(), loadUsers()]);
}
