// Runs Google's MediaPipe Face Landmarker away from the page, so drawing stays smooth.
// It would send usage statistics to Google. Nothing leaves here: requests to other sites get an empty answer,
// and the security policy (_headers) blocks them as well.
import { FaceLandmarker, FilesetResolver } from "./mediapipe/vision_bundle.js";
import { EYES, observe } from "./gaze.js";

const { fetch } = self;
self.fetch = (what, options) => new URL(what.url ?? what, import.meta.url).origin === self.location.origin
  ? fetch(what, options) : Promise.resolve(new Response("{}"));

const at = (name) => new URL(`mediapipe/${name}`, import.meta.url).href;

async function load() {
  const model = await fetch(at("face_landmarker.task"));
  if (!model.ok) throw new Error("The face model did not download.");
  return FaceLandmarker.createFromOptions(
    { wasmLoaderPath: at("vision_wasm_module_internal.js"), wasmBinaryPath: at("vision_wasm_module_internal.wasm") },
    { baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: "CPU" },
      runningMode: "VIDEO", outputFacialTransformationMatrixes: true });
}
const ready = load();
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ error: String(e?.message ?? e) }));

let last = -1;
onmessage = async ({ data: { image, t } }) => {
  const net = await ready.catch(() => null);
  if (!net) return;
  try {
    const { width: w, height: h } = image;
    last = Math.max(last + 1, Math.round(t * 1000)); // MediaPipe rejects repeated timestamps
    const found = net.detectForVideo(image, last);
    image.close();
    const face = found.faceLandmarks[0];
    if (!face) return postMessage({ t, o: null });
    const o = observe(face.map((p) => [p.x * w, p.y * h]), found.facialTransformationMatrixes[0].data, w, h);
    postMessage({ t, o, eyes: EYES.flat().map((i) => [face[i].x, face[i].y]), chin: [face[152].x, face[152].y],
      brow: [face[10].x, face[10].y] });
  } catch (e) {
    postMessage({ error: String(e?.message ?? e) });
  }
};
