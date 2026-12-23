// Runs Google's MediaPipe Face Landmarker away from the page, so drawing stays smooth.
// It would send usage statistics to Google. Nothing leaves here: requests to other sites get an empty answer,
// and the security policy (_headers) blocks them as well.
import { FaceLandmarker, FilesetResolver } from "./mediapipe/vision_bundle.js";
import { EYES, EYE_H, EYE_W, cut, observe } from "./gaze.js";

const { fetch } = self;
self.fetch = (what, options) => new URL(what.url ?? what, import.meta.url).origin === self.location.origin
  ? fetch(what, options) : Promise.resolve(new Response("{}"));

// MediaPipe looks at each picture through this canvas. When the graphics chip drops it, which a busy computer can do,
// every later answer is "no face", without an error. The page then starts a new worker.
const canvas = self.OffscreenCanvas && new OffscreenCanvas(1, 1);
canvas?.addEventListener("webglcontextlost", () => postMessage({ lost: true }));

const at = (name) => new URL(`mediapipe/${name}`, import.meta.url).href;

async function load() {
  const model = await fetch(at("face_landmarker.task"));
  if (!model.ok) throw new Error("The face model did not download.");
  return FaceLandmarker.createFromOptions(
    { wasmLoaderPath: at("vision_wasm_module_internal.js"), wasmBinaryPath: at("vision_wasm_module_internal.wasm") },
    { baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: "CPU" },
      canvas, runningMode: "VIDEO", outputFacialTransformationMatrixes: true, outputFaceBlendshapes: true });
}
const ready = load();
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ error: String(e?.message ?? e) }));

// Old browsers cannot draw here; then the calibration does without pictures of the eyes.
const pen = self.OffscreenCanvas && new OffscreenCanvas(EYE_W, EYE_H).getContext("2d", { willReadFrequently: true });
if (pen) pen.imageSmoothingQuality = "high";

/** Eye e, cut out and turned level, as brightness values (green alone is close enough). */
function gray(image, points, e) {
  pen.setTransform(...cut(points, e));
  pen.drawImage(image, 0, 0);
  const { data } = pen.getImageData(0, 0, EYE_W, EYE_H);
  return Array.from({ length: EYE_W * EYE_H }, (_, i) => data[4 * i + 1]);
}

let last = -1;
onmessage = async ({ data: { image, t } }) => {
  const net = await ready.catch(() => null);
  if (!net) return;
  try {
    const { width: w, height: h } = image;
    last = Math.max(last + 1, Math.round(t * 1000)); // MediaPipe rejects repeated timestamps
    const found = net.detectForVideo(image, last);
    const face = found.faceLandmarks[0], points = face?.map((p) => [p.x * w, p.y * h]);
    const grays = face && pen && [gray(image, points, 0), gray(image, points, 1)];
    image.close();
    if (!face) return postMessage({ t, o: null });
    const o = observe(points, found.facialTransformationMatrixes[0].data, w, h, grays);
    const sure = Object.fromEntries(found.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
    o.lids = (sure.eyeBlinkLeft + sure.eyeBlinkRight) / 2;
    postMessage({ t, o, eyes: EYES.flat().map((i) => [face[i].x, face[i].y]), chin: [face[152].x, face[152].y],
      brow: [face[10].x, face[10].y] });
  } catch (e) {
    postMessage({ error: String(e?.message ?? e) });
  }
};
