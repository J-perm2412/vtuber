import { Upload } from 'lucide-react';

interface DropOverlayProps {
  visible: boolean;
}

export function DropOverlay({ visible }: DropOverlayProps) {
  if (!visible) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#060912]/72 backdrop-blur-md transition-opacity"
    >
      <div className="studio-glass flex max-w-sm flex-col items-center rounded-2xl border-[#a6c4eb]/35 px-10 py-9 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#a6c4eb]/30 bg-[#a6c4eb]/12 text-[#d4e5fc]">
          <Upload className="h-5 w-5" />
        </div>
        <div className="font-editorial text-2xl font-medium tracking-wide text-[#f4f7fc]">
          Drop VRM Avatar
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-[#98a6be]">
          Release a <code className="font-mono-num text-[#c6d8f2]">.vrm</code>{' '}
          (VRM 0.x or 1.0) model anywhere in the viewport to load with live
          SpringBone physics and VN lighting.
        </p>
      </div>
    </div>
  );
}
