import { headers } from "next/headers";

import { STRIP_ROOM } from "@/lib/stripRoom";

/**
 * Before the first paint: the height the announcement strip had on this browser last time, as
 * `--strip-room`, so the frame the server sent opens with the strip's place held and the page does
 * not drop when the strip is drawn. Nothing is set for somebody who had no strip, or whose window
 * now has another width.
 *
 * A script, because only the browser knows; with the request's nonce, as in
 * `components/structuredData.tsx`. A stylesheet rather than a `style` on the page's root, which
 * React would report as a difference from what the server sent.
 */
const SCRIPT = `try{var k=JSON.parse(localStorage.getItem(${JSON.stringify(STRIP_ROOM)}+location.pathname.split("/")[2])||"null");if(k&&k.w===innerWidth&&k.h>0&&k.h<400){var s=new CSSStyleSheet();s.replaceSync(":root{--strip-room:"+Number(k.h)+"px}");document.adoptedStyleSheets=document.adoptedStyleSheets.concat(s)}}catch(e){}`;

export async function StripRoom() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // A browser hides the nonce after load, which would read as a mismatch.
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}
