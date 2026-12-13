import { validateDocument } from '@qkix/better-blocks-core';
import type { ValidationIssue } from '@qkix/better-blocks-core';

export interface DocumentCheck {
  status: 'valid' | 'unknown-blocks' | 'invalid';
  issues: ValidationIssue[];
  /** Blocks only another plugin could explain. */
  unknownBlocks: ValidationIssue[];
}

/**
 * Validates a document without judging what it cannot know.
 *
 * Other plugins can add block types, and they register them in the browser, so
 * the server never hears of them. Calling such a block invalid would make an AI
 * client delete somebody's chart; calling it valid would let a misspelt
 * "paragrph" through. It gets an answer of its own.
 */
export const checkDocument = (document: unknown): DocumentCheck => {
  const all = validateDocument(document).issues;
  const isUnknownBlock = ({ message }: ValidationIssue) =>
    message.startsWith('unknown block type');

  const issues = all.filter((issue) => !isUnknownBlock(issue));
  const unknownBlocks = all.filter(isUnknownBlock);

  return {
    status: issues.length
      ? 'invalid'
      : unknownBlocks.length
        ? 'unknown-blocks'
        : 'valid',
    issues,
    unknownBlocks,
  };
};
