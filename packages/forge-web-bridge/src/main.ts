import { Bridge } from "./bridge.ts";
import { parseInvite } from "./forgeweb/invite.ts";

const relayUrl = process.env.RELAY_URL;
const address = parseInvite(process.env.FORGE_WEB_LINK ?? "");
if (!relayUrl || !address) {
  console.error("Set RELAY_URL and FORGE_WEB_LINK (the Forge Web invite link with its token)");
  process.exit(1);
}

const bridge = new Bridge({ relayUrl, relayPassword: process.env.RELAY_PASSWORD ?? "", address });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    bridge.stop();
    process.exit(0);
  });
}
await bridge.start();
