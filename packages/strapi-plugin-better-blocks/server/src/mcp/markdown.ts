/**
 * The parser the editor pastes markdown with, so an AI client and a person get
 * the same blocks from the same text.
 *
 * Kept in a module of its own, and only ever imported dynamically: the remark
 * packages are ESM, which Node versions before 20.19 cannot `require`. Loaded
 * at the top of the server it would stop Strapi from starting there, MCP or no
 * MCP.
 */
export { parseMarkdownToSlate } from '../../../admin/src/components/BlocksInput/utils/parseMarkdownToSlate';
