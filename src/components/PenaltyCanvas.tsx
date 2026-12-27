import { useEffect, useRef } from 'react';
import type { DivePayload, ShotPayload } from '../../shared/multiplayer';
import { PenaltyEngine3D, type PenaltyEngineOptions } from '../game3d/PenaltyEngine3D';
import type { LiveHudSnapshot, MatchEndData } from '../types/game';

interface PenaltyCanvasProps {
  onHudUpdate: (snapshot: LiveHudSnapshot) => void;
  onMatchEnd: (data: MatchEndData) => void;
  onOnlineShotSubmit?: (shot: ShotPayload) => void;
  onOnlineDiveSubmit?: (dive: DivePayload) => void;
  engineRef: React.MutableRefObject<PenaltyEngine3D | null>;
  initialOptions: PenaltyEngineOptions;
}

export function PenaltyCanvas({
  onHudUpdate,
  onMatchEnd,
  onOnlineShotSubmit,
  onOnlineDiveSubmit,
  engineRef,
  initialOptions,
}: PenaltyCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef({
    onHudUpdate,
    onMatchEnd,
    onOnlineShotSubmit,
    onOnlineDiveSubmit,
  });

  useEffect(() => {
    callbacksRef.current = {
      onHudUpdate,
      onMatchEnd,
      onOnlineShotSubmit,
      onOnlineDiveSubmit,
    };
  }, [onHudUpdate, onMatchEnd, onOnlineShotSubmit, onOnlineDiveSubmit]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const engine = new PenaltyEngine3D(mount, {
      onHudUpdate: (snapshot) => callbacksRef.current.onHudUpdate(snapshot),
      onMatchEnd: (data) => callbacksRef.current.onMatchEnd(data),
      onOnlineShotSubmit: (shot) => callbacksRef.current.onOnlineShotSubmit?.(shot),
      onOnlineDiveSubmit: (dive) => callbacksRef.current.onOnlineDiveSubmit?.(dive),
    });
    engine.updateMode(initialOptions.mode);
    engine.updateDifficulty(initialOptions.difficulty);
    engine.setProfiles(initialOptions.playerProfile, initialOptions.guestProfile);
    engineRef.current = engine;

    const updateSize = () => {
      const rect = mount.getBoundingClientRect();
      engine.resize(rect.width, rect.height);
    };
    updateSize();

    const ro = new ResizeObserver(updateSize);
    ro.observe(mount);

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(e.key)) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
        e.preventDefault();
      }
      engine.handleKeyDown(e.key);
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      ro.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, [engineRef]);

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        engineRef.current?.handlePointerDown(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        engineRef.current?.handlePointerMove(e.clientX, e.clientY);
      }}
      onPointerUp={() => {
        engineRef.current?.handlePointerUp();
      }}
      onPointerCancel={() => {
        engineRef.current?.handlePointerUp();
      }}
    >
      <div ref={mountRef} className="h-full w-full cursor-crosshair touch-none" />
    </div>
  );
}
