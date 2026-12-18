import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'LensText',
    version: '0.1.0',
    description:
      'On-demand Live Text overlay for webpage images, paused videos, and screen regions using fully on-device WebGPU/WASM OCR.',
    permissions: ['activeTab', 'contextMenus', 'offscreen', 'scripting'],
    commands: {
      'capture-region': {
        suggested_key: {
          default: 'Ctrl+Shift+S',
          mac: 'Command+Shift+S',
        },
        description: 'Capture a screen region with LensText',
      },
    },
    optional_host_permissions: [
      'https://huggingface.co/*',
      'https://*.huggingface.co/*',
      'https://*.hf.co/*',
    ],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
