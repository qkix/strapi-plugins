export default {
  default: {
    /**
     * Content types to version, by uid. Empty means nothing is tracked.
     *
     * The default is deliberate. A plugin that silently starts writing a row on
     * every save the moment it is installed is a plugin that gets uninstalled
     * after the first disk alert.
     *
     *   'rewind': {
     *     enabled: true,
     *     config: { contentTypes: ['api::article.article'] },
     *   }
     */
    contentTypes: [] as string[],

    /**
     * Whether to version writes that do not come from an editor.
     *
     * The Content Manager, Strapi's MCP server and Phrasebook are always versioned:
     * each acts for an admin user. Everything else is ignored by default. With `true`,
     * REST/GraphQL and programmatic writes are versioned too, with `userId` left
     * null.
     *
     * Either way this only ever sees the Document Service. Writes made through
     * `strapi.db.query()` or the legacy entity service do not pass through the
     * middleware and cannot be captured.
     */
    trackApiWrites: false,

    /**
     * How long history is kept.
     *
     * On by default, because a version table that only grows is a problem the
     * plugin would be creating rather than solving. The defaults are gentle:
     * a full week of every save, then a version a day for a month, then one a
     * week - and anchors (publish, unpublish, discard, restore) and pinned
     * versions are never removed at all, whatever their age.
     *
     * Set `enabled: false` to keep everything forever and manage it yourself.
     */
    retention: {
      enabled: true,
      keepAllDays: 7,
      dailyUntilDays: 30,
      maxAgeDays: 365,
      keepAnchors: true,
    },

    /**
     * The activity log: who did what across the whole project, on a page under
     * Settings.
     *
     * Off by default. It writes a row for every change to every content type,
     * and keeps the names of the people who made them - both are for the
     * project to decide, not for an upgrade.
     *
     * - `retentionDays`: how long a row is kept, or `false` for ever.
     * - `ignore`: content types to leave out, by uid. For a type the site itself
     *   writes to all day, such as a form submission.
     */
    activityLog: {
      enabled: false,
      retentionDays: 90 as number | false,
      ignore: [] as string[],
    },

    /** When the thinning runs. Standard cron, in the server's timezone. */
    cron: '0 3 * * *',
  },

  validator(
    config: {
      contentTypes?: unknown;
      retention?: {
        keepAllDays?: number;
        dailyUntilDays?: number;
        maxAgeDays?: number;
      };
      activityLog?: { retentionDays?: unknown; ignore?: unknown };
    } = {}
  ) {
    const { contentTypes, retention, activityLog } = config;

    if (activityLog) {
      const { retentionDays = 90, ignore = [] } = activityLog;
      // Zero could mean "keep nothing" or "keep everything", so it means neither.
      if (retentionDays !== false && !(typeof retentionDays === 'number' && retentionDays > 0)) {
        throw new Error(
          '[rewind] config.activityLog.retentionDays must be a number of days, or false to keep everything'
        );
      }
      if (!Array.isArray(ignore) || ignore.some((uid) => typeof uid !== 'string')) {
        throw new Error(
          '[rewind] config.activityLog.ignore must be an array of content type uids, e.g. ["api::message.message"]'
        );
      }
    }

    if (retention) {
      const { keepAllDays = 7, dailyUntilDays = 30, maxAgeDays = 365 } = retention;
      // Out of order, the buckets overlap and the policy stops meaning what it
      // reads like - better to refuse at boot than to delete on a guess.
      if (!(keepAllDays <= dailyUntilDays && dailyUntilDays <= maxAgeDays)) {
        throw new Error(
          `[rewind] config.retention needs keepAllDays <= dailyUntilDays <= maxAgeDays (received ${keepAllDays}, ${dailyUntilDays}, ${maxAgeDays})`
        );
      }
    }

    if (contentTypes === undefined) return;

    if (!Array.isArray(contentTypes) || contentTypes.some((uid) => typeof uid !== 'string')) {
      throw new Error(
        '[rewind] config.contentTypes must be an array of content type uids, e.g. ["api::article.article"]'
      );
    }

    const invalid = contentTypes.filter((uid) => !uid.startsWith('api::'));
    if (invalid.length > 0) {
      throw new Error(
        `[rewind] config.contentTypes only supports api:: content types, received: ${invalid.join(', ')}`
      );
    }
  },
};
