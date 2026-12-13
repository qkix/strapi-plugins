import { PLUGIN_ID } from '../uids';

/**
 * Who may spend the project's translation budget.
 *
 * Separate from being allowed to edit: every press costs money, and sends the
 * text to another company. What the person may read and write is checked on top
 * of this, in the service.
 */
const canTranslate = (policyContext: any): boolean =>
  Boolean(policyContext.state?.userAbility?.can(`plugin::${PLUGIN_ID}.translate`));

export default { canTranslate };
