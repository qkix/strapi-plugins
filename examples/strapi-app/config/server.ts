import type { Core } from '@strapi/strapi';

const config = ({
  env,
}: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // For trying the plugins' MCP tools: create an admin token, connect to /mcp.
  mcp: { enabled: env.bool('MCP_ENABLED', false) },
  app: {
    keys: env.array('APP_KEYS'),
  },
});

export default config;
