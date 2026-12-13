// Theme-derived glass tints shared by every panel (Brad).
import { createContext, useContext } from 'react';

export interface UiTokens {
  panelTint: string;   // sidebar, header, chat
  paneTint: string;    // terminal panes (theme background, denser)
  chipTint: string;
  modalTint: string;   // Settings (forms want a calmer background than the palette)
  overlayTint: string; // palette, Settings, popups (layer 1, dense so text behind stays calm)
  activeTint: string;  // accent glass (seg thumb, active tab, active chip)
  dropTint: string;    // tab droplet
  solidTint: string;   // opaque accent (alpha 1): primary buttons, active chips, selected segment; text on it is var(--on-accent)
  accent: string;
}

export const UiCtx = createContext<UiTokens>({
  panelTint: 'rgba(10,13,18,0.26)', paneTint: 'rgba(0,0,0,0.5)', chipTint: 'rgba(255,255,255,0.06)',
  modalTint: 'rgba(9,12,16,0.90)', overlayTint: 'rgba(9,12,16,0.80)', activeTint: 'rgba(255,122,26,0.20)', dropTint: 'rgba(255,122,26,0.55)', solidTint: 'rgba(255,122,26,1)', accent: '#ff7a1a',
});
export const useUi = () => useContext(UiCtx);

/** True inside a collapsed region (e.g. the terminal panel in Chat view): its glass is not drawn. */
export const GlassHiddenCtx = createContext(false);
export const useGlassHidden = () => useContext(GlassHiddenCtx);
