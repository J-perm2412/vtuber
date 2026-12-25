import { trackingFrameToRig25DPose } from './blendshapeMapper';
import { clamp, computeIdleBreathing } from './headRotation';
import {
  createNeutralExpressionWeights,
  type ExpressionPreset,
  type Rig25DPose,
  type TrackingFrame,
} from './types';

export type AudioLipSyncStatus = 'idle' | 'initializing' | 'running' | 'error';

export interface AudioLipSyncCallbacks {
  onStatusChange?: (status: AudioLipSyncStatus, message?: string) => void;
}

/**
 * Web Audio API microphone lip-sync driver (AudioContext + AnalyserNode).
 * Computes RMS energy and low / mid / high vocal formant band ratios to drive
 * smooth 2.5D vowel shapes (a / i / u / e / o) along with organic
 * breathing/blink cues when webcam tracking is turned off.
 */
export class AudioLipSyncDriver {
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private timeData: Float32Array<ArrayBuffer> | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private status: AudioLipSyncStatus = 'idle';
  private lastError: string | null = null;
  private smoothedVolume = 0;
  private readonly callbacks: AudioLipSyncCallbacks;

  constructor(callbacks: AudioLipSyncCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getStatus(): AudioLipSyncStatus {
    return this.status;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  getAudioLevel(): number {
    return this.smoothedVolume;
  }

  private setStatus(status: AudioLipSyncStatus, message?: string): void {
    this.status = status;
    this.lastError = status === 'error' ? (message ?? 'Microphone error') : null;
    this.callbacks.onStatusChange?.(status, message);
  }

  async start(): Promise<boolean> {
    if (this.status === 'running' || this.status === 'initializing') {
      return this.status === 'running';
    }

    this.setStatus('initializing', 'Requesting microphone access...');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.setStatus(
        'error',
        'Microphone API unavailable in this browser environment.',
      );
      return false;
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.setStatus(
        'error',
        `Unable to access microphone (${reason}). Switch to Demo Mode to preview.`,
      );
      this.stop();
      return false;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const source = ctx.createMediaStreamSource(this.mediaStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      this.audioContext = ctx;
      this.analyser = analyser;
      this.timeData = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.setStatus('running', 'Microphone audio lip-sync active');
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.setStatus('error', `Web Audio setup failed (${reason}).`);
      this.stop();
      return false;
    }
  }

  sample(elapsedSec: number): TrackingFrame {
    const t = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
    const expressions = createNeutralExpressionWeights();

    // Gentle composed idle sway + natural blink while using audio-only mode
    const blinkCycle = t % 4.1;
    const blink =
      blinkCycle > 1.8 && blinkCycle < 1.98
        ? Math.sin(((blinkCycle - 1.8) / 0.18) * Math.PI)
        : 0;
    expressions.blinkLeft = blink;
    expressions.blinkRight = blink;
    expressions.relaxed = 0.1;

    let rms = 0;
    let lowEnergy = 0;
    let midEnergy = 0;
    let highEnergy = 0;

    if (
      this.status === 'running' &&
      this.analyser &&
      this.audioContext &&
      this.timeData &&
      this.freqData
    ) {
      this.analyser.getFloatTimeDomainData(this.timeData);
      this.analyser.getByteFrequencyData(this.freqData);

      let sumSq = 0;
      for (let i = 0; i < this.timeData.length; i++) {
        const v = this.timeData[i];
        sumSq += v * v;
      }
      rms = Math.sqrt(sumSq / this.timeData.length);

      const sampleRate = this.audioContext.sampleRate;
      const binHz = sampleRate / this.analyser.fftSize;

      const averageBand = (minHz: number, maxHz: number): number => {
        const start = Math.max(0, Math.floor(minHz / binHz));
        const end = Math.min(
          this.freqData!.length - 1,
          Math.ceil(maxHz / binHz),
        );
        if (end <= start) return 0;
        let acc = 0;
        for (let i = start; i <= end; i++) {
          acc += this.freqData![i];
        }
        return acc / ((end - start + 1) * 255);
      };

      // Approximate human vocal formant bands
      lowEnergy = averageBand(180, 650); // F1 low / 'u', 'o'
      midEnergy = averageBand(650, 1800); // F1-F2 mid / 'a', 'o'
      highEnergy = averageBand(1800, 4200); // F2-F3 high / 'i', 'e'
    }

    // Noise gate + smooth envelope
    const gated = Math.max(0, rms - 0.015) * 6.5;
    const clampedVol = clamp(gated, 0, 1);
    this.smoothedVolume = this.smoothedVolume * 0.65 + clampedVol * 0.35;

    const totalBand = Math.max(1e-4, lowEnergy + midEnergy + highEnergy);
    const lowRatio = lowEnergy / totalBand;
    const midRatio = midEnergy / totalBand;
    const highRatio = highEnergy / totalBand;

    if (this.smoothedVolume > 0.02) {
      expressions.aa = clamp(this.smoothedVolume * (0.35 + midRatio * 1.1), 0, 0.9);
      expressions.oh = clamp(this.smoothedVolume * (lowRatio * 0.85 + midRatio * 0.4), 0, 0.75);
      expressions.ou = clamp(this.smoothedVolume * Math.max(0, lowRatio - midRatio * 0.35) * 1.4, 0, 0.75);
      expressions.ee = clamp(this.smoothedVolume * highRatio * 1.15, 0, 0.7);
      expressions.ih = clamp(this.smoothedVolume * (highRatio * 0.6 + midRatio * 0.3), 0, 0.65);
    }

    const breathPose = computeIdleBreathing(t);
    const breathing = clamp(breathPose.shoulderLift / 0.0045, 0, 1);

    const headRotation = {
      pitch: 0.02 * Math.sin(t * 0.55) + this.smoothedVolume * 0.045,
      yaw: 0.08 * Math.sin(t * 0.38),
      roll: 0.04 * Math.sin(t * 0.29 + 1.1),
    };

    return {
      timestampSec: t,
      headRotation,
      expressions,
      browLift: this.smoothedVolume * 0.12,
      breathing,
      hasSignal: this.status === 'running',
    };
  }

  sampleRig25DPose(
    elapsedSec: number,
    expression: ExpressionPreset = 'calm',
  ): { pose: Rig25DPose; hasSignal: boolean } {
    const frame = this.sample(elapsedSec);
    return {
      pose: trackingFrameToRig25DPose(frame, {
        overrideExpression: expression,
        breathing: frame.breathing,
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
    if (this.audioContext) {
      this.audioContext.close().catch(() => {
        // Ignore close errors
      });
      this.audioContext = null;
    }
    this.analyser = null;
    this.timeData = null;
    this.freqData = null;
    this.smoothedVolume = 0;
    if (this.status !== 'error') {
      this.setStatus('idle');
    }
  }

  dispose(): void {
    this.stop();
  }
}
