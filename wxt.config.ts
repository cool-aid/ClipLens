import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'LensText - Offline OCR & 100% Private Text Extractor',
    short_name: 'LensText',
    version: '0.1.2',
    default_locale: 'en',
    description: '__MSG_extDescription__',
    permissions: ['activeTab', 'contextMenus', 'offscreen', 'scripting', 'storage'],
    commands: {
      'capture-region': {
        suggested_key: {
          default: 'Ctrl+Shift+S',
          mac: 'Command+Shift+S',
        },
        description: '__MSG_commandCaptureRegion__',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
