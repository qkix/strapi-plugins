import type { Core } from '@strapi/strapi';

import { ASSIGNMENT_UID, PLUGIN_ID, TRANSITION_UID } from '../uids';
import { denormalizeLocale } from '../utils/locale';
import type { Assignment, Stage, Workflow } from '../types';

export interface QueueItem {
  id: number;
  documentId: string;
  contentTypeUid: string;
  contentTypeName: string;
  /** The edit view's URL differs by kind, and only the server knows the kind. */
  contentTypeKind: 'collectionType' | 'singleType';
  locale: string | null;
  title: string;
  stage: Pick<Stage, 'id' | 'name' | 'color'> | null;
  assigneeId: number | null;
  lastTransitionAt: string | null;
}

/**
 * The "My reviews" page.
 *
 * The list view carries a stage column too, but it is per collection and per
 * page. This is the cross-cutting view: everything waiting on one reviewer, in
 * every content type at once, which is the question a reviewer actually opens
 * the admin to ask.
 */
const queue = ({ strapi }: { strapi: Core.Strapi }) => {
  const self = {
    /** Pass the ability of whoever asks, and they get only what they may read. */
    async list(
      filters: {
        assigneeId?: number | null;
        stageId?: number;
        uid?: string;
        locale?: string;
        page?: number;
        pageSize?: number;
      },
      userAbility?: any
    ): Promise<{ results: QueueItem[]; pagination: Record<string, number> }> {
      const page = Math.max(1, filters.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));

      const where: Record<string, unknown> = {};
      if (filters.assigneeId !== undefined && filters.assigneeId !== null) {
        where.assigneeId = filters.assigneeId;
      }
      if (filters.stageId !== undefined) where.stageId = filters.stageId;
      if (filters.uid !== undefined) where.contentTypeUid = filters.uid;
      if (filters.locale !== undefined) where.locale = filters.locale;

      // Who may read what is decided before the page is cut, or a page would come
      // out short and the total would count documents nobody may know about.
      const all = (await strapi.db.query(ASSIGNMENT_UID).findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      })) as Assignment[];
      const visible = userAbility
        ? ((await strapi
            .plugin(PLUGIN_ID)
            .service('access')
            .readableRows(all, userAbility)) as Assignment[])
        : all;
      const total = visible.length;
      const rows = visible.slice((page - 1) * pageSize, page * pageSize);

      const stages = await self.stageIndex();
      const results = await Promise.all(rows.map((row) => self.decorate(row, stages, userAbility)));

      return {
        results,
        pagination: { page, pageSize, pageCount: Math.ceil(total / pageSize), total },
      };
    },

    /** Every stage in every workflow, by id - a queue page spans workflows. */
    async stageIndex(): Promise<Map<number, Stage>> {
      const workflows = (await strapi
        .plugin(PLUGIN_ID)
        .service('workflow')
        .findAll()) as Workflow[];

      const index = new Map<number, Stage>();
      for (const wf of workflows) {
        for (const stage of wf.stages) index.set(stage.id, stage);
      }
      return index;
    },

    async decorate(
      row: Assignment,
      stages: Map<number, Stage>,
      userAbility?: any
    ): Promise<QueueItem> {
      const gate = strapi.plugin(PLUGIN_ID).service('gate');
      const stage = stages.get(row.stageId) ?? null;

      const mayReadTitle =
        !userAbility ||
        (await strapi
          .plugin(PLUGIN_ID)
          .service('access')
          .mayReadTitle(row.contentTypeUid, userAbility));
      const title =
        (mayReadTitle
          ? await gate.titleOf(row.contentTypeUid, row.relatedDocumentId, row.locale)
          : null) ?? row.relatedDocumentId;

      const last = (await strapi.db.query(TRANSITION_UID).findMany({
        where: {
          relatedDocumentId: row.relatedDocumentId,
          contentTypeUid: row.contentTypeUid,
          locale: row.locale,
        },
        orderBy: { createdAt: 'desc' },
        limit: 1,
      })) as Array<{ createdAt: string }>;

      const model = strapi.contentTypes[row.contentTypeUid as keyof typeof strapi.contentTypes] as
        { kind?: QueueItem['contentTypeKind']; info?: { displayName?: string } } | undefined;

      return {
        id: row.id,
        documentId: row.relatedDocumentId,
        contentTypeUid: row.contentTypeUid,
        contentTypeName: model?.info?.displayName ?? row.contentTypeUid,
        contentTypeKind: model?.kind ?? 'collectionType',
        locale: denormalizeLocale(row.locale),
        title,
        stage: stage ? { id: stage.id, name: stage.name, color: stage.color } : null,
        assigneeId: row.assigneeId,
        lastTransitionAt: last[0]?.createdAt ?? null,
      };
    },
  };

  return self;
};

export default queue;
