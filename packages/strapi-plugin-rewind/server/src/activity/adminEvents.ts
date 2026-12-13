import type { Core } from '@strapi/strapi';

import { adminName, currentActor } from './actor';
import type { NewEvent } from './types';

type Record_ = (event: NewEvent) => Promise<void>;

/**
 * The columns worth a line, and what to call them. Everything else on these
 * tables is either a secret or a side effect: a login touches the user, and
 * every use of a token touches the token.
 */
const USER_FIELDS: Record<string, string> = {
  firstname: 'name',
  lastname: 'name',
  username: 'username',
  email: 'email',
  isActive: 'active',
};
const ROLE_FIELDS: Record<string, string> = { name: 'name', description: 'description' };
const TOKEN_FIELDS: Record<string, string> = {
  name: 'name',
  description: 'description',
  type: 'type',
  lifespan: 'lifespan',
};

const FIELDS: Record<string, Record<string, string>> = {
  'admin::user': USER_FIELDS,
  'admin::role': ROLE_FIELDS,
  'admin::api-token': TOKEN_FIELDS,
};
const SUBJECTS: Record<string, string> = {
  'admin::user': 'user',
  'admin::role': 'role',
  'admin::api-token': 'api-token',
};

const nameOf = (uid: string, row: any): string | null => {
  if (uid !== 'admin::user') return row?.name ?? null;
  const name = adminName(row);
  return row?.email && name !== row.email ? `${name} (${row.email})` : name;
};

const roleNames = (row: any): string[] => (row?.roles ?? []).map((role: any) => role.name);

const without = (from: string[], these: string[]) => from.filter((name) => !these.includes(name));

/** "plugin::content-manager.explorer.read" on an article reads as "read api::article.article". */
const permissionName = (permission: any): string => {
  const action = String(permission.action).replace('plugin::content-manager.explorer.', '');
  return permission.subject ? `${action} ${permission.subject}` : action;
};

/**
 * Records what happens to accounts: signing in and out, administrators, roles,
 * permissions and API tokens.
 *
 * Only names of things are ever written down. A password change says that the
 * password changed.
 *
 * Returns a function that stops listening.
 */
export const listenToAdmin = (strapi: Core.Strapi, record: Record_): (() => void) => {
  const guard =
    <T extends unknown[]>(handler: (...args: T) => unknown) =>
    async (...args: T): Promise<void> => {
      try {
        await handler(...args);
      } catch (error) {
        // These run inside somebody's login or save, which must not fail here.
        strapi.log.error('[rewind] failed to record an event', error);
      }
    };

  /** Now, or once the surrounding transaction has made it true. */
  const recordWhenDone = async (event: NewEvent) => {
    if (!strapi.db.inTransaction()) return record(event);
    await strapi.db.transaction(async ({ onCommit }: any) => {
      onCommit(() => void record(event));
    });
  };

  const read = (uid: string, where: unknown): Promise<any> =>
    strapi.db.query(uid).findOne({
      where: where as any,
      ...(uid === 'admin::user' ? { populate: ['roles'] } : {}),
    });

  const isTracked = (uid: string, data: any): boolean =>
    Object.keys(data ?? {}).some(
      (key) => key in FIELDS[uid] || ['roles', 'password', 'accessKey', 'permissions'].includes(key)
    );

  const stopLifecycles = strapi.db.lifecycles.subscribe({
    models: Object.keys(SUBJECTS),

    afterCreate: guard(async ({ model, result }: any) => {
      const row = await read(model.uid, { id: result.id });
      await recordWhenDone({
        action: `${SUBJECTS[model.uid]}.create`,
        label: nameOf(model.uid, row),
        details: model.uid === 'admin::user' ? { roles: roleNames(row) } : null,
        actor: currentActor(strapi),
      });
    }),

    beforeUpdate: guard(async (event: any) => {
      const { uid } = event.model;
      if (!isTracked(uid, event.params.data)) return;
      event.state.rewind = await read(uid, event.params.where);
    }),

    afterUpdate: guard(async ({ model, params, result, state }: any) => {
      const { uid } = model;
      const before = state.rewind;
      if (!before || !result) return;

      const after = await read(uid, { id: before.id });
      const changed = new Set(
        Object.entries(FIELDS[uid])
          .filter(([column]) => (before[column] ?? null) !== (after[column] ?? null))
          .map(([, name]) => name)
      );
      if (params.data.password) changed.add('password');
      if (params.data.accessKey) changed.add('key');
      // A token's permissions live in a table of their own.
      if (uid === 'admin::api-token' && params.data.permissions) changed.add('permissions');

      const rolesAdded = without(roleNames(after), roleNames(before));
      const rolesRemoved = without(roleNames(before), roleNames(after));
      if (changed.size === 0 && rolesAdded.length === 0 && rolesRemoved.length === 0) return;

      await recordWhenDone({
        action: `${SUBJECTS[uid]}.update`,
        label: nameOf(uid, after),
        details: {
          ...(changed.size ? { changed: [...changed] } : {}),
          ...(rolesAdded.length ? { rolesAdded } : {}),
          ...(rolesRemoved.length ? { rolesRemoved } : {}),
        },
        actor: currentActor(strapi),
      });
    }),

    afterDelete: guard(async ({ model, result }: any) => {
      if (!result) return;
      await recordWhenDone({
        action: `${SUBJECTS[model.uid]}.delete`,
        label: nameOf(model.uid, result),
        actor: currentActor(strapi),
      });
    }),
  } as never) as unknown as () => void;

  const on = (name: string, handler: (payload: any) => unknown) =>
    strapi.eventHub.on(name, guard(handler));

  const signedIn = (action: string) =>
    on(action === 'login' ? 'admin.auth.success' : 'admin.logout', ({ user }) =>
      record({ action: `auth.${action}`, actor: { ...asAdmin(user), source: 'admin' } })
    );

  /**
   * Saving a role fires one event for what was taken away and one for what was
   * added, and a permission that was merely adjusted is in both. They belong to
   * one press of Save, so they wait for the end of the request and become one
   * line.
   */
  const pending = new WeakMap<object, { added: string[]; removed: string[] }>();

  const permissionsChanged = (side: 'added' | 'removed') => async (payload: any) => {
    const ctx = strapi.requestContext.get() as any;
    // Strapi also writes permissions at boot and while deleting a role. The
    // first is nobody's doing, and the second is already in the log.
    const roleId = /^\/admin\/roles\/(\d+)\/permissions/.exec(ctx?.request?.url ?? '')?.[1];
    if (!roleId) return;

    let changes = pending.get(ctx.res);
    if (!changes) {
      const collected = { added: [] as string[], removed: [] as string[] };
      changes = collected;
      pending.set(ctx.res, collected);
      const actor = currentActor(strapi);
      ctx.res.once(
        'close',
        guard(async () => {
          const role = await strapi.db.query('admin::role').findOne({ where: { id: roleId } });
          const added = without(collected.added, collected.removed);
          const removed = without(collected.removed, collected.added);
          const adjusted = collected.added.filter((name) => collected.removed.includes(name));
          await record({
            action: 'role.permissions',
            label: role?.name ?? null,
            details: {
              ...(added.length ? { added } : {}),
              ...(removed.length ? { removed } : {}),
              ...(adjusted.length ? { adjusted } : {}),
            },
            actor,
          });
        })
      );
    }
    changes[side].push(...[payload.permissions].flat().filter(Boolean).map(permissionName));
  };

  const media = (action: string) =>
    on(`media.${action}`, ({ media: files }) =>
      Promise.all(
        [files].flat().map((file: any) =>
          record({
            action: `media.${action}`,
            label: file?.name ?? null,
            actor: currentActor(strapi),
          })
        )
      )
    );

  const stops = [
    signedIn('login'),
    signedIn('logout'),
    on('admin.auth.error', async ({ user }) => {
      // The address that was typed is not recorded when it matches no account:
      // now and then it is a password in the wrong box.
      const account = user?.id ? await read('admin::user', { id: user.id }) : null;
      await record({
        action: 'auth.failure',
        label: account ? nameOf('admin::user', account) : null,
        actor: { type: 'public', id: null, name: null, source: 'admin' },
      });
    }),
    on('permission.create', permissionsChanged('added')),
    on('permission.delete', permissionsChanged('removed')),
    media('create'),
    media('update'),
    media('delete'),
  ];

  return () => {
    stopLifecycles();
    stops.forEach((stop) => stop());
  };
};

const asAdmin = (user: any) => ({
  type: 'admin' as const,
  id: user?.id ?? null,
  name: adminName(user),
});
