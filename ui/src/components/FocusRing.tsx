// Keyboard focus ring for text fields (portal-glass 0.1.4, N-12). Inputs are void elements and are
// clipped to their G2 shape by SquircleDom, so they cannot draw a visible ring themselves (an outline is
// clipped away, and in 0.1.3 nothing showed on the native corner-shape path). This wrapper takes the
// field's size and carries the library ring layer (useFocusRing): a corner-shape span on the native path,
// a stroked squirclePath on the SVG path / ?forceSvg; shown while the field is :focus-visible (glass.css).
// `r` must be the same token as the field's --pt-r so the ring follows the field's clip exactly.
import React, { useRef } from 'react';
import { useFocusRing, type RadiusToken } from '../glass';
import { corner } from './corners';

export function FocusRing({ r, as = 'div', className, style, children }: {
  r: RadiusToken; as?: 'div' | 'span'; className?: string; style?: React.CSSProperties; children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  useFocusRing(ref, { radius: corner(r) });
  return React.createElement(as, { ref, className: `pt-focus-ring${className ? ' ' + className : ''}`, style }, children);
}
