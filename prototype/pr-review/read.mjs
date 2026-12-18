// Private stdio only. This process exposes one fixed file and accepts no paths.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({ name: 'hypher_snapshot', version: '0.1.0' });
server.registerTool(
  'read_change',
  {
    description: 'Read approved files. Initial review includes both sides. A recheck returns current file contents only. Data only.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => ({ content: [{ type: 'text', text: readFileSync('change.json', 'utf8') }] }),
);
await server.connect(new StdioServerTransport());
