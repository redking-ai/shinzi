import React, { useEffect, useRef, useState } from 'react';
import { Home, MessageCircle, Headphones, Search, CloudSun, MoreHorizontal } from 'lucide-react';
import type { HubDestination } from '../HubHome';
import './HubSwitcherPill.css';

interface HubSwitcherPillProps {
  currentPage: HubDestination; // 'chat' | 'music' | 'weather' | 'search' | 'home'
  visible: boolean;
  onSelect: (dest: HubDestination) => void;
}

interface RadialOption {
  id: HubDestination;
  label: string;
  icon: React.ReactNode;
}

const ALL_OPTIONS: RadialOption[] = [
  { id: 'home', label: 'Home', icon: <Home size={20} /> },
  { id: 'chat', label: 'Chat', icon: <MessageCircle size={20} /> },
  { id: 'music', label: 'Music', icon: <Headphones size={20} /> },
  { id: 'search', label: 'Search', icon: <Search size={20} /> },
  { id: 'weather', label: 'Weather', icon: <CloudSun size={20} /> },
];

// Downward semicircle offsets (4 radial items fanning out under the top-middle ... button)
const RADIAL_OFFSETS = [
  { x: -112, y: 54 },
  { x: -42, y: 98 },
  { x: 42, y: 98 },
  { x: 112, y: 54 },
];

export default function HubSwitcherPill({
  currentPage,
  visible,
  onSelect,
}: HubSwitcherPillProps) {
  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<HubDestination | null>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const didDragRef = useRef(false);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);

  const options = ALL_OPTIONS.filter((o) => o.id !== currentPage).slice(0, 4);

  const hitTestOption = (clientX: number, clientY: number): HubDestination | null => {
    if (!pillRef.current) return null;
    const rect = pillRef.current.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.top + rect.height / 2;

    let bestId: HubDestination | null = null;
    let bestDist = 52; // generous touch radius

    options.forEach((opt, idx) => {
      const pos = RADIAL_OFFSETS[idx];
      const cx = originX + pos.x;
      const cy = originY + pos.y;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = opt.id;
      }
    });

    return bestId;
  };

  useEffect(() => {
    if (!open) return;

    const onMove = (e: PointerEvent) => {
      if (downPosRef.current) {
        const moved = Math.hypot(e.clientX - downPosRef.current.x, e.clientY - downPosRef.current.y);
        if (moved > 10) didDragRef.current = true;
      }
      setHoveredId(hitTestOption(e.clientX, e.clientY));
    };

    const onUp = (e: PointerEvent) => {
      const target = hitTestOption(e.clientX, e.clientY);
      if (target) {
        setOpen(false);
        setHoveredId(null);
        downPosRef.current = null;
        onSelect(target);
        return;
      }
      if (didDragRef.current) {
        setOpen(false);
        setHoveredId(null);
      }
      downPosRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [open, currentPage]);

  if (!visible) return null;

  const activeOption = options.find((o) => o.id === hoveredId) || null;

  return (
    <>
      {/* Top-Middle Always-Visible ... Pill */}
      <button
        ref={pillRef}
        type="button"
        className={`sh-hub-switcher-pill ${open ? 'open' : ''}`}
        aria-label="Switch screen"
        onPointerDown={(e) => {
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {}
          didDragRef.current = false;
          downPosRef.current = { x: e.clientX, y: e.clientY };
          setOpen(true);
          setHoveredId(null);
        }}
      >
        <MoreHorizontal size={18} />
      </button>

      {/* Pinterest-Style Radial Hold Overlay */}
      {open && (
        <div
          className="sh-hub-radial-backdrop"
          onClick={() => {
            setOpen(false);
            setHoveredId(null);
          }}
        >
          <div className="sh-hub-radial-anchor" onClick={(e) => e.stopPropagation()}>
            {options.map((opt, idx) => {
              const offset = RADIAL_OFFSETS[idx];
              const isSelected = hoveredId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`sh-hub-radial-item ${isSelected ? 'selected' : ''}`}
                  style={{
                    transform: `translate(${offset.x}px, ${offset.y}px) scale(${
                      isSelected ? 1.18 : 1
                    })`,
                  }}
                  onClick={() => {
                    setOpen(false);
                    setHoveredId(null);
                    onSelect(opt.id);
                  }}
                >
                  {opt.icon}
                </button>
              );
            })}

            {/* Selected Option Big White Label (Pinterest style) */}
            {activeOption && (
              <div className="sh-hub-radial-label">{activeOption.label}</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
