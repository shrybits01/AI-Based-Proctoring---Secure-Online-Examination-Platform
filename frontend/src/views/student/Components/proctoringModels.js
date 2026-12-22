import * as cocossd from '@tensorflow-models/coco-ssd';
import * as faceDetection from '@tensorflow-models/face-detection';
import * as tf from '@tensorflow/tfjs';

// Pass tensor shapes to WebGL shaders as uniforms so a shader compiled once is reused for other
// shapes. Cuts the multi-second shader compilation before the first check (measured ~20s → ~16s
// to the first face result, COCO ready ~31s → ~21s). Must be set before any model runs.
tf.env().set('WEBGL_USE_SHAPES_UNIFORMS', true);

let faceDetectorPromise;
let cocoModelPromise;
let inferenceQueue = Promise.resolve();

// 'full' (full-range, 192x192 input) instead of 'short' (128x128, selfie distance): the short
// model letterboxes a 16:9 webcam frame so much that a student sitting at a normal distance
// (face ~20% of the frame height) was not detected and got false "no face" violations.
export const loadFaceDetector = () => {
  if (!faceDetectorPromise) {
    faceDetectorPromise = tf.ready()
      .then(() => faceDetection.createDetector(
        faceDetection.SupportedModels.MediaPipeFaceDetector,
        { runtime: 'tfjs', maxFaces: 5, modelType: 'full' },
      ))
      .catch((error) => {
        faceDetectorPromise = null;
        throw error;
      });
  }
  return faceDetectorPromise;
};

export const loadCocoModel = () => {
  if (!cocoModelPromise) {
    cocoModelPromise = cocossd.load().catch((error) => {
      cocoModelPromise = null;
      throw error;
    });
  }
  return cocoModelPromise;
};

export const runProctoringInference = (inference) => {
  const result = inferenceQueue.then(inference, inference);
  inferenceQueue = result.then(() => undefined, () => undefined);
  return result;
};
