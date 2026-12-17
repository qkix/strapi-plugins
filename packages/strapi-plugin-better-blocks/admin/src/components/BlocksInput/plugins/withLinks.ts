import {
  type BaseEditor,
  Path,
  Transforms,
  Range,
  Editor,
  Node,
  Text,
  type NodeEntry,
  type BaseElement,
  type Operation,
} from 'slate';
import { type ReactEditor } from 'slate-react';
import { insertLink } from '../utils/links';
import { CustomElement, CustomText } from '../utils/types';

// Define the LinkEditor interface
interface LinkEditor extends BaseEditor, ReactEditor {
  lastInsertedLinkPath: Path | null;
  shouldSaveLinkPath: boolean;
}

// Update the withLinks function to accept BaseEditor
const withLinks = (editor: BaseEditor) => {
  const linkEditor = editor as LinkEditor;
  const { isInline, apply, insertText } = linkEditor;

  // Initialize the custom properties
  linkEditor.lastInsertedLinkPath = null;
  linkEditor.shouldSaveLinkPath = true;

  // Links are inline elements
  linkEditor.isInline = (element: BaseElement) => {
    return 'type' in element && element.type === 'link'
      ? true
      : isInline(element);
  };

  // Track operations to properly handle link paths
  linkEditor.apply = (operation: Operation) => {
    if (
      operation.type === 'insert_node' &&
      'type' in operation.node &&
      operation.node.type === 'link' &&
      linkEditor.shouldSaveLinkPath
    ) {
      linkEditor.lastInsertedLinkPath = operation.path;
    } else if (linkEditor.lastInsertedLinkPath) {
      // wrapNodes inserts the link after the selection and then moves the
      // selected text into it, which shifts the link back; follow it so the
      // popover still finds its own path.
      linkEditor.lastInsertedLinkPath = Path.transform(
        linkEditor.lastInsertedLinkPath,
        operation
      );
    }

    apply(operation);
  };

  // Turn an address into a link once the writer types a space after it.
  // Only the text node under the cursor counts: offsets found in the whole
  // block would point past the end of that node (issue 234).
  linkEditor.insertText = (text) => {
    const { selection } = linkEditor;
    const insideLink = Editor.above(linkEditor, {
      match: (n) => 'type' in n && n.type === 'link',
    });

    if (
      selection &&
      Range.isCollapsed(selection) &&
      !insideLink &&
      /^\s+$/.test(text)
    ) {
      const { anchor } = selection;
      const leaf = Node.get(linkEditor, anchor.path);
      const beforeText = Text.isText(leaf)
        ? leaf.text.slice(0, anchor.offset)
        : '';
      const match = beforeText.match(/https?:\/\/\S+$/);

      if (match) {
        const url = match[0];
        Transforms.select(linkEditor, {
          anchor: { path: anchor.path, offset: anchor.offset - url.length },
          focus: anchor,
        });

        // Linking while typing must not open the popover and take the cursor.
        linkEditor.shouldSaveLinkPath = false;
        insertLink(linkEditor, { url });
        linkEditor.shouldSaveLinkPath = true;

        const link = Editor.above(linkEditor, {
          match: (n) => 'type' in n && n.type === 'link',
        });
        if (link) {
          Transforms.select(
            linkEditor,
            Editor.start(linkEditor, Path.next(link[1]))
          );
        }
      }
    }

    insertText(text);
  };

  // Handle pasting URLs
  const { insertData } = linkEditor as unknown as {
    insertData: (data: DataTransfer) => void;
  };
  linkEditor.insertData = (data: DataTransfer) => {
    const text = data.getData('text/plain');
    const urlRegex = /^https?:\/\/\S+$/;

    if (text && urlRegex.test(text)) {
      if (!linkEditor.selection || Range.isCollapsed(linkEditor.selection)) {
        // If no selection, just insert the link
        linkEditor.shouldSaveLinkPath = true;
        insertLink(linkEditor, { url: text });
      } else {
        // If there's a selection, convert it to a link
        linkEditor.shouldSaveLinkPath = true;
        insertLink(linkEditor, { url: text });
      }
      return;
    }

    insertData(data);
  };

  return linkEditor;
};

export { withLinks, type LinkEditor };
