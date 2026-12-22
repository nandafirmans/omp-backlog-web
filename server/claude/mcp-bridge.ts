// Claude Code starts this as its only MCP server. It has no logic or access of its
// own: it joins Claude Code's stdio to the adapter's private socket.
import { connect } from 'node:net';

const socket = connect(process.argv[2]!);
process.stdin.pipe(socket);
socket.pipe(process.stdout);
socket.on('error', () => process.exit(1));
socket.on('close', () => process.exit(0));
