'use client';

import { useEffect, useRef } from 'react';

export default function Home() {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    let game: { start(): void; dispose(): void } | null = null;

    void import('@/game/game').then(({ Game }) => {
      if (disposed || !mountRef.current) return;
      game = new Game(mountRef.current);
      game.start();
    });

    return () => {
      disposed = true;
      game?.dispose();
      game = null;
    };
  }, []);

  return (
    <main>
      <div
        ref={mountRef}
        aria-label="Arena Combat Prototype — third-person combat sandbox"
        style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: '#0a0c11', touchAction: 'none' }}
      />
    </main>
  );
}
