/**
 * The page a Chromecast opens (cast.html): the projector view, with the phone as its controller.
 * With ?test, it tries the device out instead (device-test.ts). See plans/chromecast.md.
 */
import "@/style.css";
import { startProjector } from "@/views/projector";
import { runDeviceTest } from "./device-test";
import { getReceiver, startReceiver } from "./receiver";

const receiver = getReceiver();
if (new URLSearchParams(window.location.search).has("test")) {
  runDeviceTest(receiver);
} else if (receiver) {
  startProjector((onMessage) => startReceiver(receiver, onMessage), "cast");
}
