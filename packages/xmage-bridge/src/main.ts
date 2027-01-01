import { Bridge } from "./bridge.ts";
import { readConfig } from "./config.ts";

const bridge = new Bridge(readConfig(process.env));

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) process.exit(1);
    stopping = true;
    void bridge.stop().finally(() => process.exit(0));
  });
}

await bridge.start();
