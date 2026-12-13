/// <reference types="node" />
import type { IncomingMessage, ServerResponse } from 'node:http';

// The request and response helpers Vercel's Node.js runtime adds, as typed by `@vercel/node` 33 (the package is not installed: it is types only here, and it pulls in vulnerable build tools).
export type VercelRequest = IncomingMessage & {
  query: { [key: string]: string | string[] };
  cookies: { [key: string]: string };
  body: any;
};

export type VercelResponse = ServerResponse & {
  send: (body: any) => VercelResponse;
  json: (jsonBody: any) => VercelResponse;
  status: (statusCode: number) => VercelResponse;
  redirect: (statusOrUrl: string | number, url?: string) => VercelResponse;
};
