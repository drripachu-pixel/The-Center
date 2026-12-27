import { useEffect, useRef } from 'react';
import type { BrowserStreamState } from '../lib/useBrowserStream';

interface LiveFrameCanvasProps {
  accountId: string;
  stream: BrowserStreamState;
  ariaLabel: string;
  className?: string;
}

/**
 * Double-buffered HTML5 canvas renderer using off-thread createImageBitmap().
 * Never blanks or flickers between JPEG frames and drops stale out-of-order decodes.
 */
export function LiveFrameCanvas({
  accountId,
  stream,
  ariaLabel,
  className = '',
}: LiveFrameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const addFrameListenerRef = useRef(stream.addFrameListener);
  const getLatestBlobRef = useRef(stream.getLatestFrameBlob);
  addFrameListenerRef.current = stream.addFrameListener;
  getLatestBlobRef.current = stream.getLatestFrameBlob;

  useEffect(() => {
    let disposed = false;
    let latestSeq = 0;
    let drawnSeq = 0;
    let decoding = false;
    let pendingBlob: Blob | null = null;
    let pendingSeq = 0;

    const renderBlob = async (blob: Blob, seq: number) => {
      if (disposed) return;
      if (decoding) {
        pendingBlob = blob;
        pendingSeq = seq;
        return;
      }
      decoding = true;
      try {
        const bitmap = await createImageBitmap(blob);
        if (disposed || seq < drawnSeq) {
          bitmap.close();
          return;
        }
        const canvas = canvasRef.current;
        if (canvas) {
          // Only resize backing buffer when bitmap dimensions actually change
          // (setting canvas.width/height clears pixels!)
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }
          const ctx = canvas.getContext('2d', { alpha: false });
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0);
            drawnSeq = seq;
          }
        }
        bitmap.close();
      } catch {
        // Ignore transient decode failure on partial/aborted frame
      } finally {
        decoding = false;
        if (!disposed && pendingBlob) {
          const nextBlob = pendingBlob;
          const nextSeq = pendingSeq;
          pendingBlob = null;
          if (nextSeq >= latestSeq - 1) {
            void renderBlob(nextBlob, nextSeq);
          }
        }
      }
    };

    const handleFrame = (blob: Blob | null) => {
      if (disposed) return;
      if (!blob) {
        drawnSeq = ++latestSeq;
        pendingBlob = null;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (canvas && ctx) {
          ctx.fillStyle = '#0A0D12';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }
      latestSeq += 1;
      void renderBlob(blob, latestSeq);
    };

    const initial = getLatestBlobRef.current(accountId);
    if (initial) {
      handleFrame(initial);
    }

    const unsubscribe = addFrameListenerRef.current(accountId, handleFrame);

    return () => {
      disposed = true;
      pendingBlob = null;
      unsubscribe();
    };
  }, [accountId]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      className={className}
    />
  );
}
