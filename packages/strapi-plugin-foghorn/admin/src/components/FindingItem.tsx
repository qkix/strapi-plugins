import * as React from 'react';

import { Box, Flex, TextButton, Typography } from '@strapi/design-system';
import { Information, WarningCircle } from '@strapi/icons';

import type { Finding } from '../analysis/checks';

/** A page with fifty images should not push everything else out of sight. */
const SHOWN = 4;

export const FindingItem = ({ finding, onFix }: { finding: Finding; onFix?: () => void }) => {
  const { level, text, items = [], fix } = finding;
  const isProblem = level === 'problem';

  return (
    <Flex tag="li" alignItems="flex-start" gap={2}>
      <Box paddingTop="2px" shrink={0}>
        {isProblem ? (
          <WarningCircle fill="danger600" role="img" aria-label="Problem" />
        ) : (
          <Information fill="neutral500" role="img" aria-label="Advice" />
        )}
      </Box>
      <Flex direction="column" alignItems="flex-start" gap={1} minWidth={0}>
        <Typography variant="pi">{text}</Typography>
        {items.slice(0, SHOWN).map((item, index) => (
          <Typography
            key={index}
            variant="pi"
            textColor="neutral600"
            style={{ overflowWrap: 'anywhere' }}
          >
            {item}
          </Typography>
        ))}
        {items.length > SHOWN && (
          <Typography variant="pi" textColor="neutral600">
            and {items.length - SHOWN} more
          </Typography>
        )}
        {fix && onFix && <TextButton onClick={onFix}>{fix.label}</TextButton>}
      </Flex>
    </Flex>
  );
};
