/**
 * The address typed on a sign-in form, for the reset page its "Forgot your password?" link
 * opens, so it is not typed twice. Kept in this page's memory only, never in the browser's
 * storage or the address bar: a reload, a closed tab or the next person starts empty.
 */
let typed = "";

export function rememberTypedAddress(address: string): void {
  typed = address.trim();
}

export function typedAddress(): string {
  return typed;
}
