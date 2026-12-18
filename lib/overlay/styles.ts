import { OVERLAY_Z_INDEX } from '../protocol';

export const OVERLAY_ROOT_ID = 'lenstext-overlay-root';
export const OVERLAY_STYLE_ID = 'lenstext-overlay-styles';

export const OVERLAY_STYLES = `
#${OVERLAY_ROOT_ID} {
  position: fixed !important;
  z-index: ${OVERLAY_Z_INDEX} !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  background: transparent !important;
  box-sizing: border-box !important;
  pointer-events: auto !important;
  overflow: visible !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans CJK SC", "Noto Sans JP", "Noto Sans KR", Arial, sans-serif !important;
  font-size: 14px !important;
  font-weight: 400 !important;
  font-style: normal !important;
  line-height: 1 !important;
  letter-spacing: 0 !important;
  word-spacing: 0 !important;
  text-transform: none !important;
  text-indent: 0 !important;
  text-shadow: none !important;
  text-align: left !important;
  direction: ltr !important;
  color: transparent !important;
  -webkit-font-smoothing: antialiased !important;
  user-select: none !important;
  -webkit-user-select: none !important;
  cursor: text !important;
}

#${OVERLAY_ROOT_ID} .lenstext-lines-layer {
  position: absolute !important;
  inset: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
  background: transparent !important;
  box-sizing: border-box !important;
  pointer-events: auto !important;
  user-select: none !important;
  -webkit-user-select: none !important;
  cursor: text !important;
}

#${OVERLAY_ROOT_ID} .lenstext-line {
  position: absolute !important;
  display: block !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  outline: 0 !important;
  background: transparent !important;
  box-sizing: border-box !important;
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans CJK SC", "Noto Sans JP", "Noto Sans KR", Arial, sans-serif !important;
  font-weight: 400 !important;
  font-style: normal !important;
  font-variant: normal !important;
  line-height: 1 !important;
  letter-spacing: 0 !important;
  word-spacing: 0 !important;
  text-indent: 0 !important;
  text-transform: none !important;
  text-decoration: none !important;
  text-shadow: none !important;
  white-space: pre !important;
  transform-origin: 0 0 !important;
  pointer-events: auto !important;
  user-select: text !important;
  -webkit-user-select: text !important;
  cursor: text !important;
}

#${OVERLAY_ROOT_ID} .lenstext-line::selection {
  background: rgba(37, 99, 235, 0.32) !important;
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
}

#${OVERLAY_ROOT_ID} .lenstext-line::-moz-selection {
  background: rgba(37, 99, 235, 0.32) !important;
  color: transparent !important;
}

#${OVERLAY_ROOT_ID} .lenstext-close {
  position: absolute !important;
  top: 6px !important;
  right: 6px !important;
  z-index: 2 !important;
  width: 24px !important;
  height: 24px !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 1px solid rgba(255, 255, 255, 0.22) !important;
  border-radius: 9999px !important;
  background: rgba(15, 23, 42, 0.78) !important;
  color: #f8fafc !important;
  -webkit-text-fill-color: #f8fafc !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
  font-size: 16px !important;
  font-weight: 500 !important;
  line-height: 22px !important;
  text-align: center !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28) !important;
  pointer-events: auto !important;
  user-select: none !important;
  -webkit-user-select: none !important;
  cursor: pointer !important;
  opacity: 0.9 !important;
  transition: opacity 120ms ease, background-color 120ms ease !important;
}

#${OVERLAY_ROOT_ID} .lenstext-close:hover {
  opacity: 1 !important;
  background: rgba(15, 23, 42, 0.95) !important;
}

#${OVERLAY_ROOT_ID} .lenstext-close:focus-visible {
  outline: 2px solid #60a5fa !important;
  outline-offset: 2px !important;
}

#${OVERLAY_ROOT_ID} .lenstext-status {
  position: absolute !important;
  top: 8px !important;
  left: 8px !important;
  z-index: 2 !important;
  max-width: calc(100% - 44px) !important;
  margin: 0 !important;
  padding: 5px 10px !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  border-radius: 9999px !important;
  background: rgba(15, 23, 42, 0.84) !important;
  color: #f8fafc !important;
  -webkit-text-fill-color: #f8fafc !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
  font-size: 12px !important;
  font-weight: 500 !important;
  line-height: 1.3 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  display: inline-flex !important;
  align-items: center !important;
  gap: 6px !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24) !important;
  pointer-events: none !important;
  user-select: none !important;
  -webkit-user-select: none !important;
}

#${OVERLAY_ROOT_ID} .lenstext-status[data-variant="error"] {
  background: rgba(153, 27, 27, 0.9) !important;
  border-color: rgba(254, 202, 202, 0.3) !important;
}

#${OVERLAY_ROOT_ID} .lenstext-spinner {
  width: 11px !important;
  height: 11px !important;
  border: 2px solid rgba(248, 250, 252, 0.3) !important;
  border-top-color: #f8fafc !important;
  border-radius: 50% !important;
  display: inline-block !important;
  flex-shrink: 0 !important;
  animation: lenstext-spin 0.75s linear infinite !important;
}

@keyframes lenstext-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
`;

/**
 * Ensures the scoped light-DOM stylesheet is injected into the document.
 */
export function ensureOverlayStyles(doc: Document = document): HTMLStyleElement {
  const existing = doc.getElementById(OVERLAY_STYLE_ID);
  if (existing instanceof HTMLStyleElement) {
    return existing;
  }

  const style = doc.createElement('style');
  style.id = OVERLAY_STYLE_ID;
  style.textContent = OVERLAY_STYLES;
  const parent = doc.head || doc.documentElement;
  parent.appendChild(style);
  return style;
}
