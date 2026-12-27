import { API_BASE } from "@/lib/api/client";

/**
 * What a request asked for, without the API's host and without the account's name: a plain read
 * carries that name in its address (`?org=`, `client.ts` `plainRead`) and every other request in
 * `X-Org-Slug`. A test names the path either way; `org` is the account the address named, or null.
 */
export function requestOf(input: RequestInfo | URL): { path: string; org: string | null } {
  const url = input instanceof Request ? input.url : String(input);
  const path = url.startsWith(API_BASE) ? url.slice(API_BASE.length) : url;
  const named = /[?&]org=([^&]*)$/.exec(path);
  return named ? { path: path.slice(0, named.index), org: decodeURIComponent(named[1]!) } : { path, org: null };
}

/** `requestOf`, for a stub that asks only which path it is. */
export function requestPath(input: RequestInfo | URL): string {
  return requestOf(input).path;
}
