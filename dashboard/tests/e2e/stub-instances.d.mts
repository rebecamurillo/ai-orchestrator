import type { Server } from 'node:http';

export function createStubInstances(options: { readToken: string; writeToken: string }): Server;
