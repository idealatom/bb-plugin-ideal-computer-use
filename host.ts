import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract } from "./contract";
import { inspect } from "./transcript";
import { appIcons } from "./icons";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    icons: (requests, context) => appIcons(requests, context.signal),
    inspect: (request, context) => inspect(request, context.signal),
  },
});
