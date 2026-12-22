import { pause } from "./demo.js";
import { openBoard, useCamera } from "./live.js";

document.querySelector("#camera").onclick = () => { pause(); useCamera(); };
document.querySelector("#board-only").onclick = () => { pause(); openBoard(); };
