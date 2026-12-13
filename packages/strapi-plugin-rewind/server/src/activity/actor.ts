import type { Core } from '@strapi/strapi';

/**
 * - `admin`: somebody with an account in the admin panel
 * - `api-token`: a Content API token
 * - `user`: an end user of the site, signed in through the Content API
 * - `public`: a request nobody signed in to
 * - `server`: no request at all - a cron job, a script, a bootstrap function
 */
export type ActorType = 'admin' | 'api-token' | 'user' | 'public' | 'server';

export interface Actor {
  type: ActorType;
  id: number | null;
  /** Kept with the event, so it still reads after the account is gone. */
  name: string | null;
  source: 'admin' | 'mcp' | 'api' | 'server';
}

export const adminName = (user: any): string | null =>
  [user?.firstname, user?.lastname].filter(Boolean).join(' ') ||
  user?.username ||
  user?.email ||
  null;

/**
 * Who is behind the code that is running.
 *
 * `ctx.state.user` alone does not answer that. The Content API puts the site's
 * own users there as well, and their ids are counted from 1 just like the
 * administrators' - so end user 1 would pass for administrator 1.
 */
export const currentActor = (strapi: Core.Strapi): Actor => {
  const ctx = strapi.requestContext.get() as any;
  if (!ctx) return { type: 'server', id: null, name: null, source: 'server' };

  const { user, auth } = ctx.state ?? {};
  const strategy: string | undefined = auth?.strategy?.name;

  // Routes without authentication, such as the login itself, have no strategy.
  if (!strategy || strategy === 'admin' || strategy === 'admin-token') {
    const source = /^\/mcp(?:[/?]|$)/.test(ctx.request?.url ?? '') ? 'mcp' : 'admin';
    return user
      ? { type: 'admin', id: user.id, name: adminName(user), source }
      : { type: 'public', id: null, name: null, source };
  }

  const who = auth.credentials;
  if (!who) return { type: 'public', id: null, name: null, source: 'api' };

  return strategy.endsWith('api-token')
    ? { type: 'api-token', id: who.id ?? null, name: who.name ?? null, source: 'api' }
    : {
        type: 'user',
        id: Number.isInteger(who.id) ? who.id : null,
        name: who.username ?? who.email ?? null,
        source: 'api',
      };
};
