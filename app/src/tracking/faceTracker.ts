import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';
import {
  extractBrowLiftFromARKit,
  mapARKitToVRM,
  trackingFrameToRig25DPose,
} from './blendshapeMapper';
import { extractHeadRotationFromMatrix } from './headRotation';
import {
  createNeutralExpressionWeights,
  createZeroHeadRotation,
  type ExpressionPreset,
  type Rig25DPose,
  type TrackingFrame,
} from './types';

const DEFAULT_WASM_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const DEFAULT_FACE_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export type FaceTrackerStatus =
  | 'idle'
  | 'initializing'
  | 'running'
  | 'error';

export interface FaceTrackerCallbacks {
  onStatusChange?: (status: FaceTrackerStatus, message?: string) => void;
}

/**
 * MediaPipe FaceLandmarker webcam tracking controller.
 * Safely handles headless browsers, missing cameras, denied permissions,
 * and GPU-to-CPU delegate fallback without throwing unhandled exceptions.
 */
export class MediaPipeFaceTracker {
  private landmarker: FaceLandmarker | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private mediaStream: MediaStream | null = null;
  private status: FaceTrackerStatus = 'idle';
  private lastError: string | null = null;
  private lastVideoTime = -1;
  private lastFrame: TrackingFrame = {
    timestampSec: 0,
    headRotation: createZeroHeadRotation(),
    expressions: createNeutralExpressionWeights(),
    browLift: 0,
    hasSignal: false,
  };
  private readonly callbacks: FaceTrackerCallbacks;

  constructor(callbacks: FaceTrackerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getStatus(): FaceTrackerStatus {
    return this.status;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.videoElement;
  }

  private setStatus(status: FaceTrackerStatus, message?: string): void {
    this.status = status;
    this.lastError = status === 'error' ? (message ?? 'Tracking error') : null;
    this.callbacks.onStatusChange?.(status, message);
  }

  async start(): Promise<boolean> {
    if (this.status === 'running' || this.status === 'initializing') {
      return this.status === 'running';
    }

    this.setStatus('initializing', 'Requesting camera & loading MediaPipe FaceLandmarker...');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.setStatus(
        'error',
        'Webcam API unavailable in this browser environment. Switch to Demo Mode or Pose Lab.',
      );
      return false;
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.setStatus(
        'error',
        `Unable to access webcam (${reason}). Falling back safely — use Demo Mode or Pose Lab to preview.`,
      );
      this.stop();
      return false;
    }

    try {
      const video = document.createElement('video');
      video.srcObject = this.mediaStream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      this.videoElement = video;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.setStatus('error', `Failed to start webcam stream playback (${reason}).`);
      this.stop();
      return false;
    }

    try {
      if (!this.landmarker) {
        const vision = await FilesetResolver.forVisionTasks(DEFAULT_WASM_BASE_URL);
        try {
          this.landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: DEFAULT_FACE_LANDMARKER_MODEL_URL,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        } catch {
          // Graceful CPU fallback when WebGL delegate for MediaPipe is unavailable
          this.landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: DEFAULT_FACE_LANDMARKER_MODEL_URL,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        }
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.setStatus(
        'error',
        `MediaPipe model initialization failed (${reason}). Check network access or use Demo Mode.`,
      );
      this.stop();
      return false;
    }

    this.lastVideoTime = -1;
    this.setStatus('running', 'Webcam FaceLandmarker active');
    return true;
  }

  /**
   * Samples the latest video frame synchronously (called from the studio render loop).
   */
  sample(nowMs: number): TrackingFrame {
    const timestampSec = nowMs / 1000;
    if (
      this.status !== 'running' ||
      !this.landmarker ||
      !this.videoElement ||
      this.videoElement.readyState < 2
    ) {
      return {
        ...this.lastFrame,
        timestampSec,
      };
    }

    const currentVideoTime = this.videoElement.currentTime;
    if (currentVideoTime === this.lastVideoTime) {
      return {
        ...this.lastFrame,
        timestampSec,
      };
    }
    this.lastVideoTime = currentVideoTime;

    let result: FaceLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(this.videoElement, nowMs);
    } catch {
      return {
        ...this.lastFrame,
        timestampSec,
      };
    }

    const blendshapeCats = result.faceBlendshapes?.[0]?.categories;
    const matrixData = result.facialTransformationMatrixes?.[0]?.data;

    if (!blendshapeCats && !matrixData) {
      this.lastFrame = {
        ...this.lastFrame,
        timestampSec,
        hasSignal: false,
      };
      return this.lastFrame;
    }

    const headRotation = matrixData
      ? extractHeadRotationFromMatrix(matrixData, { mirror: true })
      : this.lastFrame.headRotation;

    const expressions = blendshapeCats
      ? mapARKitToVRM(blendshapeCats)
      : this.lastFrame.expressions;

    const browLift = blendshapeCats
      ? extractBrowLiftFromARKit(blendshapeCats)
      : (this.lastFrame.browLift ?? 0);

    this.lastFrame = {
      timestampSec,
      headRotation,
      expressions,
      browLift,
      hasSignal: true,
    };
    return this.lastFrame;
  }

  sampleRig25DPose(
    nowMs: number,
    options: { overrideExpression?: ExpressionPreset | null; breathing?: number } = {},
  ): { pose: Rig25DPose; hasSignal: boolean } {
    const frame = this.sample(nowMs);
    return {
      pose: trackingFrameToRig25DPose(frame, {
        overrideExpression: options.overrideExpression,
        breathing: options.breathing,
        browLift: frame.browLift,
      }),
      hasSignal: frame.hasSignal,
    };
  }

  stop(): void {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.videoElement) {
      this.videoElement.pause();
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }
    this.lastVideoTime = -1;
    if (this.status !== 'error') {
      this.setStatus('idle');
    }
  }

  dispose(): void {
    this.stop();
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore disposal errors
      }
      this.landmarker = null;
    }
  }
}
