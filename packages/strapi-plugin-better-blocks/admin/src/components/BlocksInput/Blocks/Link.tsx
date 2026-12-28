import * as React from 'react';

import {
  Box,
  Button,
  Checkbox,
  Field,
  Flex,
  Popover,
  useComposedRefs,
} from '@strapi/design-system';
import { useIntl } from 'react-intl';
import { Path, Transforms } from 'slate';
import { type RenderElementProps, ReactEditor } from 'slate-react';
import { styled } from 'styled-components';

import { type BlocksStore, useBlocksEditorContext } from '../BlocksEditor';
import { isValidLinkUrl } from '../utils/isValidLinkUrl';
import { editLink } from '../utils/links';
import {
  CustomElement,
  isLinkNode,
  LinkNode,
  type Block,
} from '../utils/types';

const StyledLink = styled(Box)`
  text-decoration: none;
`;

const RemoveButton = styled(Button)<{ $visible: boolean }>`
  visibility: ${(props) => (props.$visible ? 'visible' : 'hidden')};
`;

interface LinkContentProps extends RenderElementProps {
  link: LinkNode;
}

interface CustomReactEditor extends ReactEditor {
  lastInsertedLinkPath: Path | null;
}

const LinkContent = React.forwardRef<HTMLAnchorElement, LinkContentProps>(
  ({ link, children, attributes }, forwardedRef) => {
    const { formatMessage } = useIntl();
    const { editor } = useBlocksEditorContext('Link') as unknown as {
      editor: CustomReactEditor;
    };
    const path = ReactEditor.findPath(editor, link);
    const [popoverOpen, setPopoverOpen] = React.useState(
      editor.lastInsertedLinkPath
        ? Path.equals(path, editor.lastInsertedLinkPath)
        : false
    );
    const elementText = link.children
      .map((child) => ('text' in child ? child.text : ''))
      .join('');
    const [linkText, setLinkText] = React.useState(elementText);
    const [linkUrl, setLinkUrl] = React.useState(link.url);
    const [openInNewTab, setOpenInNewTab] = React.useState(
      link.target === '_blank'
    );
    const linkInputRef = React.useRef<HTMLInputElement>(null);
    const isLastInsertedLink = editor.lastInsertedLinkPath
      ? !Path.equals(path, editor.lastInsertedLinkPath)
      : true;
    const [isSaveDisabled, setIsSaveDisabled] = React.useState(false);

    // The text can change in the editor while the popover is closed, so the
    // fields start from the link as it is now (issue 237).
    const openPopover = () => {
      setLinkText(elementText);
      setLinkUrl(link.url);
      setOpenInNewTab(link.target === '_blank');
      setIsSaveDisabled(false);
      setPopoverOpen(true);
    };

    const onLinkChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      setLinkUrl(e.target.value);
      setIsSaveDisabled(!isValidLinkUrl(e.target.value));
    };

    const handleSave: React.FormEventHandler = (e) => {
      e.stopPropagation();

      // Focusing the popover's fields clears the editor's selection, so find
      // the link by its own path rather than through the selection.
      Transforms.select(editor, ReactEditor.findPath(editor, link));

      editLink(editor, {
        url: linkUrl,
        text: linkText,
        target: openInNewTab ? '_blank' : undefined,
        rel: openInNewTab ? 'noopener noreferrer' : undefined,
      });
      setPopoverOpen(false);
      editor.lastInsertedLinkPath = null;
      ReactEditor.focus(editor);
    };

    const removeThisLink = () => {
      Transforms.unwrapNodes(editor, {
        at: ReactEditor.findPath(editor, link),
      });
      setPopoverOpen(false);
      editor.lastInsertedLinkPath = null;
    };

    const handleClose = () => {
      if (link.url === '') {
        removeThisLink();
      }

      setPopoverOpen(false);
      ReactEditor.focus(editor);
    };

    React.useEffect(() => {
      // Focus on the link input element when the popover opens
      if (popoverOpen) linkInputRef.current?.focus();
    }, [popoverOpen]);

    const inputNotDirty =
      !linkText ||
      !linkUrl ||
      (link.url &&
        link.url === linkUrl &&
        elementText &&
        elementText === linkText &&
        openInNewTab === (link.target === '_blank'));

    return (
      <Popover.Root open={popoverOpen}>
        <Popover.Trigger>
          <StyledLink
            {...attributes}
            ref={forwardedRef}
            tag="a"
            href={link.url}
            target={link.target}
            rel={link.rel}
            onClick={openPopover}
            color="primary600"
          >
            {children}
          </StyledLink>
        </Popover.Trigger>
        <Popover.Content onPointerDownOutside={handleClose}>
          <Flex padding={4} direction="column" gap={4}>
            <Field.Root width="368px">
              <Flex direction="column" gap={1} alignItems="stretch">
                <Field.Label>
                  {formatMessage({
                    id: 'components.Blocks.popover.text',
                    defaultMessage: 'Text',
                  })}
                </Field.Label>
                <Field.Input
                  name="text"
                  placeholder={formatMessage({
                    id: 'components.Blocks.popover.text.placeholder',
                    defaultMessage: 'Enter link text',
                  })}
                  value={linkText}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setLinkText(e.target.value);
                  }}
                />
              </Flex>
            </Field.Root>
            <Field.Root width="368px">
              <Flex direction="column" gap={1} alignItems="stretch">
                <Field.Label>
                  {formatMessage({
                    id: 'components.Blocks.popover.link',
                    defaultMessage: 'Link',
                  })}
                </Field.Label>
                <Field.Input
                  ref={linkInputRef}
                  name="url"
                  placeholder={formatMessage({
                    id: 'components.Blocks.popover.link.placeholder',
                    defaultMessage: 'Paste link',
                  })}
                  value={linkUrl}
                  onChange={onLinkChange}
                />
              </Flex>
            </Field.Root>
            <Flex width="368px">
              <Checkbox
                checked={openInNewTab}
                onCheckedChange={(checked: boolean) => setOpenInNewTab(checked)}
              >
                {formatMessage({
                  id: 'components.Blocks.popover.openInNewTab',
                  defaultMessage: 'Open in new tab',
                })}
              </Checkbox>
            </Flex>
            <Flex justifyContent="space-between" width="100%">
              <RemoveButton
                variant="danger-light"
                onClick={removeThisLink}
                $visible={isLastInsertedLink}
              >
                {formatMessage({
                  id: 'components.Blocks.popover.remove',
                  defaultMessage: 'Remove',
                })}
              </RemoveButton>
              <Flex gap={2}>
                <Button variant="tertiary" onClick={handleClose}>
                  {formatMessage({
                    id: 'global.cancel',
                    defaultMessage: 'Cancel',
                  })}
                </Button>
                <Button
                  disabled={Boolean(inputNotDirty) || isSaveDisabled}
                  onClick={handleSave}
                >
                  {formatMessage({
                    id: 'global.save',
                    defaultMessage: 'Save',
                  })}
                </Button>
              </Flex>
            </Flex>
          </Flex>
        </Popover.Content>
      </Popover.Root>
    );
  }
);

const Link = React.forwardRef<HTMLAnchorElement, RenderElementProps>(
  (props, forwardedRef) => {
    if (!isLinkNode(props.element as unknown as CustomElement)) {
      return null;
    }

    return (
      <LinkContent
        {...props}
        link={props.element as LinkNode}
        ref={forwardedRef}
      />
    );
  }
);

const linkBlocks: Pick<BlocksStore, 'link'> = {
  link: {
    renderElement: (props) => (
      <Link element={props.element} attributes={props.attributes}>
        {props.children}
      </Link>
    ),
    // No handleConvert here, links are created via the link button in the toolbar
    matchNode: (node) => node.type === 'link',
    isInBlocksSelector: false,
  },
};

export { linkBlocks };
