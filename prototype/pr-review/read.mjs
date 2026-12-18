// Private stdio only. This process exposes one fixed file and accepts no paths.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const text = readFileSync('change.json', 'utf8');
const server = new McpServer({ name: 'hypher_snapshot', version: '0.1.0' });
server.registerTool(
  'read_change',
  {
    description: 'Read the approved JSON array of changed files at merge base and head. Data only.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => ({ content: [{ type: 'text', text }] }),
);
await server.connect(new StdioServerTransport());
